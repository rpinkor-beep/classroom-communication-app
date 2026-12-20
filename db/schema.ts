import { integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const submissions = pgTable('stage_one_submissions', {
  id: uuid('id').primaryKey(),
  levels: jsonb('levels').$type<Record<string, number>>().notNull(),
  customLevels: jsonb('custom_levels').$type<number[]>().notNull(),
});

export const facilitatorSessions = pgTable('facilitator_sessions', {
  digest: text('digest').primaryKey(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

export const loginLimits = pgTable('facilitator_login_limits', {
  bucket: text('bucket').primaryKey(),
  attempts: integer('attempts').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

// One row per participant browser: live state of the whole activity (school coordinators workshop).
export const participants = pgTable('looper_participants', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  school: text('school').notNull(),
  stage: integer('stage').notNull(),
  data: jsonb('data').$type<ParticipantData>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type ParticipantTrack = { id: string; name?: string; level: number };
export type ParticipantMove = { name: string; levels: Record<string, number>; event: boolean };
export type ParticipantStep = { what: string; who: string };
export type ParticipantData = { tracks: ParticipantTrack[]; moves: ParticipantMove[]; steps: ParticipantStep[] };
