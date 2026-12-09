import { sql } from 'drizzle-orm';
import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const PROVIDERS_SLUG_UNIQUE_CONSTRAINT = 'providers_slug_unique';

export const providers = pgTable('providers', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  slug: text('slug').notNull().unique(PROVIDERS_SLUG_UNIQUE_CONSTRAINT),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export type ProviderRow = typeof providers.$inferSelect;
