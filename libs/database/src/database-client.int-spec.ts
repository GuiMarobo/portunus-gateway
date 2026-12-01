import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabaseClient, type DatabaseClient } from './database-client';
import { startTestDatabase, type TestDatabase } from './testing';

const STATEMENT_TIMEOUT_MS = 50;
const SLOW_QUERY_SECONDS = 1;
const QUERY_CANCELED_SQLSTATE = '57014';
const SINGLE_CONNECTION = 1;

describe('database client', () => {
  let database: TestDatabase | undefined;
  let client: DatabaseClient | undefined;

  beforeAll(async () => {
    database = await startTestDatabase();
    client = createDatabaseClient({
      url: database.url,
      poolMax: SINGLE_CONNECTION,
      statementTimeoutMs: STATEMENT_TIMEOUT_MS,
      applicationName: 'statement-timeout-test',
      onIdleClientError: () => undefined,
    });
  });

  afterAll(async () => {
    await client?.close();
    await database?.stop();
  });

  function started(): DatabaseClient {
    if (!client) {
      throw new Error('test database did not start');
    }
    return client;
  }

  it('cancels a statement that runs past the statement timeout and keeps the connection usable', async () => {
    const { db } = started();

    const slowQuery = db.execute(sql`SELECT pg_sleep(${SLOW_QUERY_SECONDS})`);

    await expect(slowQuery).rejects.toMatchObject({
      cause: { code: QUERY_CANCELED_SQLSTATE },
    });
    expect((await db.execute(sql`SELECT 1 AS alive`)).rows).toEqual([{ alive: 1 }]);
  });
});
