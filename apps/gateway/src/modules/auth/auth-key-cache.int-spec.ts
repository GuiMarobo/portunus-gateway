import { createHash, randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.factory';
import { MemoryLogDestination } from '../../testing/memory-log-destination';
import { TEST_ADMIN_API_KEY } from '../../testing/test-environment';
import {
  startTestInfrastructure,
  type TestInfrastructure,
} from '../../testing/test-infrastructure';

const POSITIVE_TTL_SECONDS = 60;
const NEGATIVE_TTL_SECONDS = 10;
const NEVER_ISSUED_KEY = `ptn_${'B'.repeat(43)}`;
const ADMIN_HEADERS = { authorization: `Bearer ${TEST_ADMIN_API_KEY}` };

interface IssuedKey {
  readonly id: string;
  readonly key: string;
}

function cacheKeyOf(apiKey: string): string {
  return `auth:key:${createHash('sha256').update(apiKey).digest('hex')}`;
}

describe('api key cache in Redis', () => {
  let infrastructure: TestInfrastructure | undefined;
  let app: NestFastifyApplication | undefined;

  beforeAll(async () => {
    infrastructure = await startTestInfrastructure();
    app = await createApp(
      infrastructure.environment({ LOG_LEVEL: 'silent' }),
      new MemoryLogDestination(),
    );
  });

  afterAll(async () => {
    await app?.close();
    await infrastructure?.stop();
  });

  function started(): { app: NestFastifyApplication; infrastructure: TestInfrastructure } {
    if (!app || !infrastructure) {
      throw new Error('test infrastructure did not start');
    }
    return { app, infrastructure };
  }

  async function issueKey(): Promise<IssuedKey> {
    const tenant = await started().app.inject({
      method: 'POST',
      url: '/admin/tenants',
      headers: ADMIN_HEADERS,
      payload: { name: `tenant-${randomUUID()}` },
    });
    const { id: tenantId } = tenant.json<{ id: string }>();
    const issued = await started().app.inject({
      method: 'POST',
      url: `/admin/tenants/${tenantId}/api-keys`,
      headers: ADMIN_HEADERS,
      payload: {},
    });
    return issued.json<IssuedKey>();
  }

  async function listModelsStatus(apiKey: string): Promise<number> {
    const response = await started().app.inject({
      method: 'GET',
      url: '/v1/models',
      headers: { authorization: `Bearer ${apiKey}` },
    });
    return response.statusCode;
  }

  async function cachedEntry(apiKey: string): Promise<{ value: unknown; ttlSeconds: number }> {
    const { client } = started().infrastructure.redis;
    const raw = await client.get(cacheKeyOf(apiKey));
    return {
      value: raw === null ? null : JSON.parse(raw),
      ttlSeconds: await client.ttl(cacheKeyOf(apiKey)),
    };
  }

  it('authenticates the second call with the same key from the cache, without Postgres', async () => {
    const { id, key } = await issueKey();
    expect(await listModelsStatus(key)).toBe(200);

    const entry = await cachedEntry(key);
    await started().infrastructure.database.query('DELETE FROM api_keys WHERE id = $1', [id]);

    expect(entry.value).toMatchObject({ kind: 'known', credential: { apiKeyId: id } });
    expect(entry.ttlSeconds).toBeGreaterThan(0);
    expect(entry.ttlSeconds).toBeLessThanOrEqual(POSITIVE_TTL_SECONDS);
    expect(await listModelsStatus(key)).toBe(200);
  });

  it('remembers a key that was never issued for the negative ttl', async () => {
    expect(await listModelsStatus(NEVER_ISSUED_KEY)).toBe(401);

    const entry = await cachedEntry(NEVER_ISSUED_KEY);

    expect(entry.value).toEqual({ kind: 'unknown' });
    expect(entry.ttlSeconds).toBeGreaterThan(0);
    expect(entry.ttlSeconds).toBeLessThanOrEqual(NEGATIVE_TTL_SECONDS);
  });

  it('treats an entry in an unexpected format as a miss and rewrites it', async () => {
    const { id, key } = await issueKey();
    await started().infrastructure.redis.client.set(cacheKeyOf(key), '{"kind":"known"');

    expect(await listModelsStatus(key)).toBe(200);
    expect((await cachedEntry(key)).value).toMatchObject({
      kind: 'known',
      credential: { apiKeyId: id },
    });
  });
});
