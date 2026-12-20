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
