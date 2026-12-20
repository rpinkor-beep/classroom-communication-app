import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Config, Context } from '@netlify/functions';
import { and, eq, gt, lte, sql } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { facilitatorSessions, loginLimits, submissions } from '../../db/schema.js';
import { maxOptional, tracks as catalog } from '../../public/assets/catalog.mjs';

const facilitatorCookie = '__Host-looper-facilitator';
const submissionCookie = '__Host-looper-participant';
const sessionSeconds = 8 * 60 * 60;
const attemptWindow = 10 * 60;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const tokenFormat = /^[A-Za-z0-9_-]{43}$/;
const allowedTracks = new Map(catalog.map(track => [track.id, track]));
const requiredTracks = catalog.filter(track => track.initial !== undefined);

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function reply(body: unknown, status = 200, headers?: HeadersInit) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('Cache-Control', 'private, no-store');
  responseHeaders.set('X-Content-Type-Options', 'nosniff');
  return Response.json(body, { status, headers: responseHeaders });
}

function getCookie(request: Request, name: string) {
  return request.headers.get('cookie')?.split(';').map(cookie => cookie.trim())
    .find(cookie => cookie.startsWith(`${name}=`))?.slice(name.length + 1) ?? '';
}

function setCookie(name: string, value: string, age: number) {
  return `${name}=${value}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Strict`;
}

async function verifiedSession(request: Request) {
  const token = getCookie(request, facilitatorCookie);
  if (!tokenFormat.test(token)) return false;
  const [session] = await db.select({ digest: facilitatorSessions.digest }).from(facilitatorSessions)
    .where(and(eq(facilitatorSessions.digest, digest(token)), gt(facilitatorSessions.expiresAt, new Date()))).limit(1);
  return Boolean(session);
}

async function readObject(request: Request): Promise<Record<string, unknown> | null> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return null;
  if (Number(request.headers.get('content-length')) > 4096) return null;
  try {
    const raw = await request.text();
    if (raw.length > 4096) return null;
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function isLevel(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100 && value % 5 === 0;
}

async function submit(request: Request) {
  const body = await readObject(request);
  const receivedLevels = body?.levels;
  const custom = body?.customLevels;
  if (!body || typeof body.id !== 'string' || !uuid.test(body.id) || !receivedLevels ||
      typeof receivedLevels !== 'object' || Array.isArray(receivedLevels) || !Array.isArray(custom) || !custom.every(isLevel)) {
    return reply({ error: 'invalid_submission' }, 400);
  }
  const levels: Record<string, number> = {};
  for (const [trackId, value] of Object.entries(receivedLevels)) {
    if (!allowedTracks.has(trackId) || !isLevel(value)) return reply({ error: 'invalid_track' }, 400);
    levels[trackId] = value;
  }
  if (requiredTracks.some(track => levels[track.id] === undefined || levels[track.id] < 10)) {
    return reply({ error: 'invalid_fixed_tracks' }, 400);
  }
  const optional = Object.keys(levels).length - requiredTracks.length + custom.length;
  if (optional < 1 || optional > maxOptional) return reply({ error: 'invalid_track_count' }, 400);

  const previousId = getCookie(request, submissionCookie);
  const id = uuid.test(previousId) ? previousId : body.id;
  const customLevels = custom as number[];
  await db.insert(submissions).values({ id, levels, customLevels })
    .onConflictDoUpdate({ target: submissions.id, set: { levels, customLevels } });
  return reply({ saved: true }, 200, { 'Set-Cookie': setCookie(submissionCookie, id, 24 * 60 * 60) });
}

async function countAttempt(bucket: string, now: Date) {
  const [result] = await db.insert(loginLimits).values({
    bucket, attempts: 1, expiresAt: new Date(now.getTime() + attemptWindow * 1000),
  }).onConflictDoUpdate({
    target: loginLimits.bucket,
    set: { attempts: sql`${loginLimits.attempts} + 1` },
  }).returning({ attempts: loginLimits.attempts });
  return result.attempts;
}

async function login(request: Request, context: Context) {
  const passcode = Netlify.env.get('FACILITATOR_CODE');
  if (!passcode || !/^\d{4}$/.test(passcode)) return reply({ error: 'login_unavailable' }, 503);
  const body = await readObject(request);
  if (typeof body?.code !== 'string' || !/^\d{4}$/.test(body.code)) return reply({ error: 'invalid_code' }, 400);

  const now = new Date();
  const window = Math.floor(now.getTime() / (attemptWindow * 1000));
  const addressBucket = createHmac('sha256', passcode).update(`${window}:${context.ip ?? 'unavailable'}`).digest('hex');
  const [globalAttempts, ipAttempts] = await Promise.all([
    countAttempt(`window:${window}`, now), countAttempt(addressBucket, now),
  ]);
  if (ipAttempts > 5 || globalAttempts > 18) return reply({ error: 'too_many_attempts' }, 429, { 'Retry-After': String(attemptWindow) });
  if (!timingSafeEqual(Buffer.from(passcode), Buffer.from(body.code))) return reply({ error: 'invalid_code' }, 401);

  const token = randomBytes(32).toString('base64url');
  await Promise.all([
    db.delete(facilitatorSessions).where(lte(facilitatorSessions.expiresAt, now)),
    db.delete(loginLimits).where(lte(loginLimits.expiresAt, now)),
  ]);
  await db.insert(facilitatorSessions).values({ digest: digest(token), expiresAt: new Date(now.getTime() + sessionSeconds * 1000) });
  return reply({ authenticated: true }, 200, { 'Set-Cookie': setCookie(facilitatorCookie, token, sessionSeconds) });
}

async function summary(request: Request) {
  if (!await verifiedSession(request)) return reply({ error: 'login_required' }, 401);
  const results = await db.select({ levels: submissions.levels, customLevels: submissions.customLevels }).from(submissions);
  const byTrack = new Map(catalog.map(track => [track.id, { selected: 0, totalLevel: 0 }]));
  let customSelected = 0;
  let customCount = 0;
  let customVolume = 0;
  for (const result of results) {
    for (const [trackId, level] of Object.entries(result.levels)) {
      const stats = byTrack.get(trackId);
      if (stats) { stats.selected += 1; stats.totalLevel += level; }
    }
    if (result.customLevels.length) customSelected += 1;
    customCount += result.customLevels.length;
    customVolume += result.customLevels.reduce((sum, level) => sum + level, 0);
  }
  const tracks = Array.from(byTrack, ([id, stats]) => ({
    id, selected: stats.selected, average: stats.selected ? Math.round(stats.totalLevel / stats.selected) : null,
  }));
  tracks.push({ id: 'custom', selected: customSelected, average: customCount ? Math.round(customVolume / customCount) : null });
  return reply({ total: results.length, tracks });
}

export default async function handler(request: Request, context: Context) {
  const origin = request.headers.get('origin');
  if (request.headers.get('sec-fetch-site') === 'cross-site' || (origin && origin !== new URL(request.url).origin)) {
    return reply({ error: 'origin_not_allowed' }, 403);
  }
  try {
    if (request.method === 'PUT') return await submit(request);
    if (request.method === 'POST') return await login(request, context);
    if (request.method === 'GET') return await summary(request);
    if (request.method === 'DELETE') {
      const token = getCookie(request, facilitatorCookie);
      if (tokenFormat.test(token)) await db.delete(facilitatorSessions).where(eq(facilitatorSessions.digest, digest(token)));
      return reply({ authenticated: false }, 200, { 'Set-Cookie': setCookie(facilitatorCookie, '', 0) });
    }
    return reply({ error: 'method_not_allowed' }, 405, { Allow: 'GET, POST, PUT, DELETE' });
  } catch {
    return reply({ error: 'temporarily_unavailable' }, 503);
  }
}

export const config: Config = { path: '/api/workshop' };
