import { sql } from 'drizzle-orm';
import { boolean, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const TENANT_STATUSES = ['active', 'suspended'] as const;
export const TENANTS_NAME_UNIQUE_CONSTRAINT = 'tenants_name_unique';

export const tenantStatus = pgEnum('tenant_status', TENANT_STATUSES);

export const tenants = pgTable('tenants', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  name: text('name').notNull().unique(TENANTS_NAME_UNIQUE_CONSTRAINT),
  status: tenantStatus('status').notNull().default('active'),
  storeContent: boolean('store_content').notNull().default(true),
  redactPii: boolean('redact_pii').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => sql`now()`),
});

export type TenantRow = typeof tenants.$inferSelect;
export type NewTenantRow = typeof tenants.$inferInsert;
