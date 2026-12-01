import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

const CONNECTION_TIMEOUT_MS = 5_000;

export type Database = NodePgDatabase<typeof schema>;

export interface DatabaseClientOptions {
  readonly url: string;
  readonly poolMax: number;
  readonly statementTimeoutMs: number;
  readonly applicationName: string;
  readonly onIdleClientError: (error: Error) => void;
}

export interface DatabaseClient {
  readonly db: Database;
  close(): Promise<void>;
}

export function createDatabaseClient(options: DatabaseClientOptions): DatabaseClient {
  const pool = new Pool({
    connectionString: options.url,
    max: options.poolMax,
    statement_timeout: options.statementTimeoutMs,
    application_name: options.applicationName,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
  });
  pool.on('error', options.onIdleClientError);
  return {
    db: drizzle(pool, { schema }),
    close: () => pool.end(),
  };
}
