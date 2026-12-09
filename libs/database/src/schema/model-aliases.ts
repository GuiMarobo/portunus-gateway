import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { providers } from './providers';

export const MODEL_ALIASES_NAME_UNIQUE_CONSTRAINT = 'model_aliases_name_unique';
const ALIAS_TARGETS_PRIMARY_KEY = 'alias_targets_pk';
const ALIAS_TARGETS_ALIAS_FOREIGN_KEY = 'alias_targets_alias_id_fk';
const ALIAS_TARGETS_PROVIDER_FOREIGN_KEY = 'alias_targets_provider_id_fk';
const ALIAS_TARGETS_POSITION_CHECK = 'alias_targets_position_non_negative';
const ALIAS_TARGETS_MODEL_CHECK = 'alias_targets_model_not_empty';

export const modelAliases = pgTable('model_aliases', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  name: text('name').notNull().unique(MODEL_ALIASES_NAME_UNIQUE_CONSTRAINT),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => sql`now()`),
});

export const aliasTargets = pgTable(
  'alias_targets',
  {
    aliasId: uuid('alias_id').notNull(),
    position: integer('position').notNull(),
    providerId: uuid('provider_id').notNull(),
    model: text('model').notNull(),
  },
  (table) => [
    primaryKey({ name: ALIAS_TARGETS_PRIMARY_KEY, columns: [table.aliasId, table.position] }),
    foreignKey({
      name: ALIAS_TARGETS_ALIAS_FOREIGN_KEY,
      columns: [table.aliasId],
      foreignColumns: [modelAliases.id],
    }).onDelete('cascade'),
    foreignKey({
      name: ALIAS_TARGETS_PROVIDER_FOREIGN_KEY,
      columns: [table.providerId],
      foreignColumns: [providers.id],
    }).onDelete('restrict'),
    check(ALIAS_TARGETS_POSITION_CHECK, sql`${table.position} >= 0`),
    check(ALIAS_TARGETS_MODEL_CHECK, sql`char_length(${table.model}) > 0`),
  ],
);

export type ModelAliasRow = typeof modelAliases.$inferSelect;
export type AliasTargetRow = typeof aliasTargets.$inferSelect;
