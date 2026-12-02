import { startTestDatabase, type TestDatabase } from '@portunus/database/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.factory';
import { MemoryLogDestination } from './testing/memory-log-destination';
import { TEST_ADMIN_API_KEY, testEnvironment } from './testing/test-environment';

const GATEWAY_CONNECTIONS_QUERY =
  "SELECT count(*)::int AS connections FROM pg_stat_activity WHERE application_name = 'portunus-gateway'";

describe('database connection lifecycle', () => {
  let database: TestDatabase | undefined;

  beforeAll(async () => {
    database = await startTestDatabase();
  });

  afterAll(async () => {
    await database?.stop();
  });

  async function gatewayConnections(): Promise<number> {
    if (!database) {
      throw new Error('test database did not start');
    }
    const [row] = await database.query<{ connections: number }>(GATEWAY_CONNECTIONS_QUERY);
    return row?.connections ?? 0;
  }

  it('closes every pooled connection when the gateway shuts down', async () => {
    if (!database) {
      throw new Error('test database did not start');
    }
    const app = await createApp(
      testEnvironment({ DATABASE_URL: database.url, LOG_LEVEL: 'silent' }),
      new MemoryLogDestination(),
    );
    await app.inject({
      method: 'POST',
      url: '/admin/tenants',
      headers: { authorization: `Bearer ${TEST_ADMIN_API_KEY}` },
      payload: { name: 'lifecycle' },
    });
    expect(await gatewayConnections()).toBeGreaterThan(0);

    await app.close();

    await expect.poll(gatewayConnections).toBe(0);
  });
});
