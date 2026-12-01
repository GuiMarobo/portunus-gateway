import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.factory';
import { MemoryLogDestination } from '../../testing/memory-log-destination';
import { TEST_ADMIN_API_KEY } from '../../testing/test-environment';
import {
  startTestInfrastructure,
  type TestInfrastructure,
} from '../../testing/test-infrastructure';

const ADMIN_HEADERS = { authorization: `Bearer ${TEST_ADMIN_API_KEY}` };
const REQUESTS_DURING_OUTAGE = 5;
const CACHE_FAILURE_MESSAGE = 'api key cache unavailable, authenticating against the database';

interface IssuedKey {
  readonly tenantId: string;
  readonly key: string;
}

interface Outage {
  readonly app: NestFastifyApplication;
  readonly logs: MemoryLogDestination;
}

async function issueKey(app: NestFastifyApplication): Promise<IssuedKey> {
  const tenant = await app.inject({
    method: 'POST',
    url: '/admin/tenants',
    headers: ADMIN_HEADERS,
    payload: { name: `tenant-${randomUUID()}` },
  });
  const { id: tenantId } = tenant.json<{ id: string }>();
  const issued = await app.inject({
    method: 'POST',
    url: `/admin/tenants/${tenantId}/api-keys`,
    headers: ADMIN_HEADERS,
    payload: {},
  });
  return { tenantId, key: issued.json<{ key: string }>().key };
}

function listModels(app: NestFastifyApplication, apiKey: string) {
  return app.inject({
    method: 'GET',
    url: '/v1/models',
    headers: { authorization: `Bearer ${apiKey}` },
  });
}

async function startApp(infrastructure: TestInfrastructure): Promise<Outage> {
  const logs = new MemoryLogDestination();
  const app = await createApp(infrastructure.environment({ LOG_LEVEL: 'warn' }), logs);
  return { app, logs };
}

describe('with Redis down', () => {
  let infrastructure: TestInfrastructure | undefined;
  let outage: Outage | undefined;
  let issued: IssuedKey | undefined;

  beforeAll(async () => {
    infrastructure = await startTestInfrastructure();
    outage = await startApp(infrastructure);
    issued = await issueKey(outage.app);
    await infrastructure.redis.stop();
  });

  afterAll(async () => {
    await outage?.app.close();
    await infrastructure?.database.stop();
  });

  it('authenticates tenant keys against Postgres, warning once instead of on every request', async () => {
    if (!outage || !issued) {
      throw new Error('test infrastructure did not start');
    }
    const statuses: number[] = [];
    for (let request = 0; request < REQUESTS_DURING_OUTAGE; request += 1) {
      statuses.push((await listModels(outage.app, issued.key)).statusCode);
    }

    expect(statuses).toEqual([200, 200, 200, 200, 200]);
    expect(
      outage.logs.entries().filter((entry) => entry.msg === CACHE_FAILURE_MESSAGE),
    ).toHaveLength(1);
  });
});

describe('with Postgres down', () => {
  let infrastructure: TestInfrastructure | undefined;
  let outage: Outage | undefined;
  let cachedKey: IssuedKey | undefined;
  let uncachedKey: IssuedKey | undefined;

  beforeAll(async () => {
    infrastructure = await startTestInfrastructure();
    outage = await startApp(infrastructure);
    cachedKey = await issueKey(outage.app);
    uncachedKey = await issueKey(outage.app);
    await listModels(outage.app, cachedKey.key);
    await infrastructure.database.stop();
  });

  afterAll(async () => {
    await outage?.app.close();
    await infrastructure?.redis.stop();
  });

  function started(): { app: NestFastifyApplication; cached: IssuedKey; uncached: IssuedKey } {
    if (!outage || !cachedKey || !uncachedKey) {
      throw new Error('test infrastructure did not start');
    }
    return { app: outage.app, cached: cachedKey, uncached: uncachedKey };
  }

  it('authenticates a key already in the cache', async () => {
    const { app, cached } = started();

    expect((await listModels(app, cached.key)).statusCode).toBe(200);
  });

  it('answers 503 server_error, not 401, for a key it cannot verify', async () => {
    const { app, uncached } = started();

    const response = await listModels(app, uncached.key);

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      error: { type: 'server_error', code: 'service_unavailable' },
    });
  });

  it('answers 503 on admin routes', async () => {
    const { app, cached } = started();

    const response = await app.inject({
      method: 'GET',
      url: `/admin/tenants/${cached.tenantId}/api-keys`,
      headers: ADMIN_HEADERS,
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      error: { type: 'server_error', code: 'service_unavailable' },
    });
  });
});
