import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { providers } from './providers';

export const MODEL_PRICES_START_UNIQUE_INDEX = 'model_prices_provider_model_valid_from_unique';
const MODEL_PRICES_PROVIDER_FOREIGN_KEY = 'model_prices_provider_id_fk';
const MODEL_PRICES_INPUT_CHECK = 'model_prices_input_non_negative';
const MODEL_PRICES_OUTPUT_CHECK = 'model_prices_output_non_negative';
const MODEL_PRICES_MODEL_CHECK = 'model_prices_model_not_empty';

export const modelPrices = pgTable(
  'model_prices',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    providerId: uuid('provider_id').notNull(),
    model: text('model').notNull(),
    inputMicroUsdPer1m: bigint('input_micro_usd_per_1m', { mode: 'bigint' }).notNull(),
    outputMicroUsdPer1m: bigint('output_micro_usd_per_1m', { mode: 'bigint' }).notNull(),
    validFrom: timestamp('valid_from', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: MODEL_PRICES_PROVIDER_FOREIGN_KEY,
      columns: [table.providerId],
      foreignColumns: [providers.id],
    }).onDelete('restrict'),
    uniqueIndex(MODEL_PRICES_START_UNIQUE_INDEX).on(table.providerId, table.model, table.validFrom),
    check(MODEL_PRICES_INPUT_CHECK, sql`${table.inputMicroUsdPer1m} >= 0`),
    check(MODEL_PRICES_OUTPUT_CHECK, sql`${table.outputMicroUsdPer1m} >= 0`),
    check(MODEL_PRICES_MODEL_CHECK, sql`char_length(${table.model}) > 0`),
  ],
);

export type ModelPriceRow = typeof modelPrices.$inferSelect;
