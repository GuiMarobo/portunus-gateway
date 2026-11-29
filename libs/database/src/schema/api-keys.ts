import { sql } from 'drizzle-orm';
import {
  customType,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenants } from './tenants';

export const API_KEYS_TENANT_FOREIGN_KEY = 'api_keys_tenant_id_fk';
const API_KEYS_KEY_HASH_UNIQUE_INDEX = 'api_keys_key_hash_unique';
const API_KEYS_TENANT_ID_INDEX = 'api_keys_tenant_id_idx';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
});

export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid('tenant_id').notNull(),
    keyHash: bytea('key_hash').notNull(),
    keyPrefix: text('key_prefix').notNull(),
    name: text('name'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: API_KEYS_TENANT_FOREIGN_KEY,
      columns: [table.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    uniqueIndex(API_KEYS_KEY_HASH_UNIQUE_INDEX).on(table.keyHash),
    index(API_KEYS_TENANT_ID_INDEX).on(table.tenantId),
  ],
);

export type ApiKeyRow = typeof apiKeys.$inferSelect;
export type NewApiKeyRow = typeof apiKeys.$inferInsert;
