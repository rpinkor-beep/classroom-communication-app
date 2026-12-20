import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Config, Context } from '@netlify/functions';
import { and, asc, eq, gt, lte, sql } from 'drizzle-orm';
import { db } from '../../db/index.js';
import {
  facilitatorSessions, loginLimits, participants,
  type ParticipantData, type ParticipantMove, type ParticipantStep, type ParticipantTrack,
} from '../../db/schema.js';
import { maxCustom, maxMoves, maxOptional, maxSteps, tracks as catalog } from '../../public/assets/catalog.mjs';

const facilitatorCookie = '__Host-looper-facilitator';
const sessionSeconds = 10 * 60 * 60;
const attemptWindow = 10 * 60;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const customId = /^custom-\d{1,3}$/;
const tokenFormat = /^[A-Za-z0-9_-]{43}$/;
const allowedTracks = new Set(catalog.map(track => track.id));
const requiredTracks = catalog.filter(track => track.initial !== undefined).map(track => track.id);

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

// The facilitator page sends the token as a Bearer header (works in in-app browsers that drop cookies);
// the HttpOnly cookie stays as a fallback.
function facilitatorToken(request: Request) {
  const bearer = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? '';
  return tokenFormat.test(bearer) ? bearer : getCookie(request, facilitatorCookie);
}

async function verifiedSession(request: Request) {
  const token = facilitatorToken(request);
  if (!tokenFormat.test(token)) return false;
  const [session] = await db.select({ digest: facilitatorSessions.digest }).from(facilitatorSessions)
    .where(and(eq(facilitatorSessions.digest, digest(token)), gt(facilitatorSessions.expiresAt, new Date()))).limit(1);
  return Boolean(session);
}

async function readObject(request: Request, limit = 4096): Promise<Record<string, unknown> | null> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return null;
  if (Number(request.headers.get('content-length')) > limit) return null;
  try {
    const raw = await request.text();
    if (raw.length > limit) return null;
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

const isLevel = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100 && value % 5 === 0;

function text(value: unknown, max: number) {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  return clean.length <= max ? clean : null;
}

function parseTracks(value: unknown): ParticipantTrack[] | null {
  if (!Array.isArray(value) || value.length > requiredTracks.length + maxOptional) return null;
  const seen = new Set<string>();
  const result: ParticipantTrack[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') return null;
    const { id, level, name } = entry as Record<string, unknown>;
    if (typeof id !== 'string' || seen.has(id) || !isLevel(level)) return null;
    if (allowedTracks.has(id)) {
      result.push({ id, level });
    } else if (customId.test(id)) {
      const label = text(name, 60);
      if (!label) return null;
      result.push({ id, name: label, level });
    } else {
      return null;
    }
    seen.add(id);
  }
  if (result.filter(track => track.name !== undefined).length > maxCustom) return null;
  for (const id of requiredTracks) {
    const track = result.find(item => item.id === id);
    if (!track || track.level < 10) return null;
  }
  return result;
}

function parseMoves(value: unknown, trackIds: Set<string>): ParticipantMove[] | null {
  if (!Array.isArray(value) || value.length > maxMoves) return null;
  const result: ParticipantMove[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') return null;
    const { name, levels, event } = entry as Record<string, unknown>;
    const label = text(name, 80);
    if (!label || !levels || typeof levels !== 'object' || Array.isArray(levels)) return null;
    const clean: Record<string, number> = {};
    for (const [id, level] of Object.entries(levels)) {
      if (!isLevel(level)) return null;
      if (trackIds.has(id) || id === 'surprise') clean[id] = level;
    }
    result.push({ name: label, levels: clean, event: event === true });
  }
  return result;
}

function parseSteps(value: unknown): ParticipantStep[] | null {
  if (!Array.isArray(value) || value.length > maxSteps) return null;
  const result: ParticipantStep[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') return null;
    const what = text((entry as Record<string, unknown>).what, 300);
    const who = text((entry as Record<string, unknown>).who, 120);
    if (what === null || who === null) return null;
    if (what || who) result.push({ what, who });
  }
  return result;
}

async function submit(request: Request) {
  const body = await readObject(request, 16384);
  if (!body || typeof body.id !== 'string' || !uuid.test(body.id)) return reply({ error: 'invalid_submission' }, 400);
  const name = text(body.name, 60);
  const school = text(body.school, 80);
  const stage = body.stage;
  if (!name || school === null || typeof stage !== 'number' || ![0, 1, 2].includes(stage)) {
    return reply({ error: 'invalid_participant' }, 400);
  }
  const tracks = parseTracks(body.tracks);
  if (!tracks) return reply({ error: 'invalid_tracks' }, 400);
  const moves = parseMoves(body.moves, new Set(tracks.map(track => track.id)));
  const steps = parseSteps(body.steps);
  if (!moves || !steps) return reply({ error: 'invalid_progress' }, 400);

  const data: ParticipantData = { tracks, moves, steps };
  const now = new Date();
  await db.insert(participants).values({ id: body.id, name, school, stage, data, updatedAt: now })
    .onConflictDoUpdate({ target: participants.id, set: { name, school, stage, data, updatedAt: now } });
  return reply({ saved: true });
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
  // FACILITATOR_CODE in Netlify overrides the workshop default.
  const passcode = Netlify.env.get('FACILITATOR_CODE') || '1234';
  if (!passcode || !/^\d{4}$/.test(passcode)) return reply({ error: 'login_unavailable' }, 503);
  const body = await readObject(request);
  if (typeof body?.code !== 'string' || !/^\d{4}$/.test(body.code)) return reply({ error: 'invalid_code' }, 400);

  const now = new Date();
  const window = Math.floor(now.getTime() / (attemptWindow * 1000));
  const addressBucket = createHmac('sha256', passcode).update(`${window}:${context.ip ?? 'unavailable'}`).digest('hex');
  const [globalAttempts, ipAttempts] = await Promise.all([
    countAttempt(`window:${window}`, now), countAttempt(addressBucket, now),
  ]);
  if (ipAttempts > 8 || globalAttempts > 30) return reply({ error: 'too_many_attempts' }, 429, { 'Retry-After': String(attemptWindow) });
  if (!timingSafeEqual(Buffer.from(passcode), Buffer.from(body.code))) return reply({ error: 'invalid_code' }, 401);

  const token = randomBytes(32).toString('base64url');
  await Promise.all([
    db.delete(facilitatorSessions).where(lte(facilitatorSessions.expiresAt, now)),
    db.delete(loginLimits).where(lte(loginLimits.expiresAt, now)),
  ]);
  await db.insert(facilitatorSessions).values({ digest: digest(token), expiresAt: new Date(now.getTime() + sessionSeconds * 1000) });
  return reply({ authenticated: true, token }, 200, { 'Set-Cookie': setCookie(facilitatorCookie, token, sessionSeconds) });
}

async function board(request: Request) {
  if (!await verifiedSession(request)) return reply({ error: 'login_required' }, 401);
  const rows = await db.select({
    id: participants.id, name: participants.name, school: participants.school, stage: participants.stage,
    data: participants.data, updatedAt: participants.updatedAt,
  }).from(participants).orderBy(asc(participants.createdAt), asc(participants.id));
  return reply({
    serverTime: new Date().toISOString(),
    participants: rows.map((row, index) => ({ ...row, number: index + 1, updatedAt: row.updatedAt.toISOString() })),
  });
}

async function remove(request: Request) {
  const scope = new URL(request.url).searchParams.get('scope');
  const token = facilitatorToken(request);
  if (scope === 'workshop') {
    if (!await verifiedSession(request)) return reply({ error: 'login_required' }, 401);
    await db.delete(participants);
    return reply({ cleared: true });
  }
  if (tokenFormat.test(token)) await db.delete(facilitatorSessions).where(eq(facilitatorSessions.digest, digest(token)));
  return reply({ authenticated: false }, 200, { 'Set-Cookie': setCookie(facilitatorCookie, '', 0) });
}

export default async function handler(request: Request, context: Context) {
  const origin = request.headers.get('origin');
  if (request.headers.get('sec-fetch-site') === 'cross-site' || (origin && origin !== new URL(request.url).origin)) {
    return reply({ error: 'origin_not_allowed' }, 403);
  }
  try {
    if (request.method === 'PUT') return await submit(request);
    if (request.method === 'POST') return await login(request, context);
    if (request.method === 'GET') return await board(request);
    if (request.method === 'DELETE') return await remove(request);
    return reply({ error: 'method_not_allowed' }, 405, { Allow: 'GET, POST, PUT, DELETE' });
  } catch {
    return reply({ error: 'temporarily_unavailable' }, 503);
  }
}

export const config: Config = { path: '/api/workshop' };
