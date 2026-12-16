import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.factory';
import { MemoryLogDestination } from '../../testing/memory-log-destination';
import { mockProviderBaseUrl } from '../../testing/mock-provider';
import { TENANT_PROBE_PATH, TenantProbeModule } from '../../testing/tenant-probe.module';
import { TEST_ADMIN_API_KEY } from '../../testing/test-environment';
import {
  startTestInfrastructure,
  type TestInfrastructure,
} from '../../testing/test-infrastructure';
import { ALIAS_CATALOG, type AliasCatalog } from '../routing/domain/alias-catalog';

const ADMIN_HEADERS = { authorization: `Bearer ${TEST_ADMIN_API_KEY}` };
const REQUESTS_DURING_OUTAGE = 5;
const CACHE_FAILURE_MESSAGE = 'api key cache unavailable, authenticating against the database';
const CACHE_INVALIDATION_FAILED_MESSAGE = 'api key cache invalidation failed';
const WARN_LEVEL = 40;
const CREATED = 201;
const API_KEY_FORMAT = /^ptn_[0-9A-Za-z]{43}$/;
const PRICED_ALIAS = 'priced-during-outage';
const PRICED_MODEL = 'mock-priced-during-outage';
const COST_HEADER = 'x-gateway-cost-usd';

interface IssuedKey {
  readonly tenantId: string;
  readonly key: string;
}

interface Outage {
  readonly app: NestFastifyApplication;
  readonly logs: MemoryLogDestination;
}

async function createTenant(app: NestFastifyApplication): Promise<string> {
  const tenant = await app.inject({
    method: 'POST',
    url: '/admin/tenants',
    headers: ADMIN_HEADERS,
    payload: { name: `tenant-${randomUUID()}` },
  });
  return tenant.json<{ id: string }>().id;
}

function requestKey(app: NestFastifyApplication, tenantId: string) {
  return app.inject({
    method: 'POST',
    url: `/admin/tenants/${tenantId}/api-keys`,
    headers: ADMIN_HEADERS,
    payload: {},
  });
}

async function issueKey(app: NestFastifyApplication): Promise<IssuedKey> {
  const tenantId = await createTenant(app);
  const issued = await requestKey(app, tenantId);
  return { tenantId, key: issued.json<{ key: string }>().key };
}

function probeTenantRoute(app: NestFastifyApplication, apiKey: string) {
  return app.inject({
    method: 'GET',
    url: TENANT_PROBE_PATH,
    headers: { authorization: `Bearer ${apiKey}` },
  });
}

async function startApp(infrastructure: TestInfrastructure): Promise<Outage> {
  const logs = new MemoryLogDestination();
  const environment = infrastructure.environment({
    LOG_LEVEL: 'warn',
    MOCK_PROVIDER_BASE_URL: mockProviderBaseUrl(),
  });
  const app = await createApp(environment, logs, {
    additionalModules: [TenantProbeModule],
  });
  return { app, logs };
}

async function createPricedAlias(app: NestFastifyApplication): Promise<void> {
  await app.inject({
    method: 'POST',
    url: '/admin/aliases',
    headers: ADMIN_HEADERS,
    payload: { name: PRICED_ALIAS, targets: [{ provider: 'mock', model: PRICED_MODEL }] },
  });
  await app.inject({
    method: 'POST',
    url: '/admin/prices',
    headers: ADMIN_HEADERS,
    payload: {
      provider: 'mock',
      model: PRICED_MODEL,
      input_usd_per_1m: '1',
      output_usd_per_1m: '2',
    },
  });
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
      statuses.push((await probeTenantRoute(outage.app, issued.key)).statusCode);
    }

    expect(statuses).toEqual([200, 200, 200, 200, 200]);
    expect(
      outage.logs.entries().filter((entry) => entry.msg === CACHE_FAILURE_MESSAGE),
    ).toHaveLength(1);
  });

  it('still issues a key, answering 201 with it, and warns that the cache was not invalidated', async () => {
    if (!outage) {
      throw new Error('test infrastructure did not start');
    }
    const tenantId = await createTenant(outage.app);

    const response = await requestKey(outage.app, tenantId);
    const issued = response.json<{ id: string; key: string }>();

    expect(response.statusCode).toBe(CREATED);
    expect(issued.key).toMatch(API_KEY_FORMAT);
    expect(outage.logs.entries()).toContainEqual(
      expect.objectContaining({
        level: WARN_LEVEL,
        msg: CACHE_INVALIDATION_FAILED_MESSAGE,
        tenant_id: tenantId,
        api_key_id: issued.id,
      }),
    );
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
    await probeTenantRoute(outage.app, cachedKey.key);
    await createPricedAlias(outage.app);
    await outage.app.get<AliasCatalog>(ALIAS_CATALOG).targetsOf(PRICED_ALIAS);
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

    expect((await probeTenantRoute(app, cached.key)).statusCode).toBe(200);
  });

  it('answers 503 server_error, not 401, for a key it cannot verify', async () => {
    const { app, uncached } = started();

    const response = await probeTenantRoute(app, uncached.key);

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      error: { type: 'server_error', code: 'service_unavailable' },
    });
  });

  it('answers 503 on inference when the alias catalog cannot be read', async () => {
    const { app, cached } = started();

    const response = await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { authorization: `Bearer ${cached.key}` },
      payload: { model: 'rapido', messages: [{ role: 'user', content: 'Hi' }] },
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      error: { type: 'server_error', code: 'service_unavailable' },
    });
  });

  it('answers 200 without the cost header when the alias is cached but its price cannot be read', async () => {
    const { app, cached } = started();

    const response = await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { authorization: `Bearer ${cached.key}` },
      payload: { model: PRICED_ALIAS, messages: [{ role: 'user', content: 'Hi' }] },
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers).not.toHaveProperty(COST_HEADER);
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
