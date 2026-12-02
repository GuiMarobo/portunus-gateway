import { createHash, randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.factory';
import { REDIS_COMMAND_TIMEOUT_MS } from '../../redis-connection';
import { MemoryLogDestination } from '../../testing/memory-log-destination';
import { TEST_ADMIN_API_KEY } from '../../testing/test-environment';
import {
  startTestInfrastructure,
  type TestInfrastructure,
} from '../../testing/test-infrastructure';

const ADMIN_HEADERS = { authorization: `Bearer ${TEST_ADMIN_API_KEY}` };
const REDIS_WRITE_PAUSE_MS = REDIS_COMMAND_TIMEOUT_MS / 2;
const AUTH_CACHE_TTL_SECONDS = 60;
const WARN_LEVEL = 40;
const REJECT_LAST_USED_WRITES = `
  CREATE FUNCTION reject_last_used_write() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN RAISE EXCEPTION 'last_used_at write rejected by the test'; END $$;
  CREATE TRIGGER reject_last_used_write BEFORE UPDATE OF last_used_at ON api_keys
  FOR EACH ROW EXECUTE FUNCTION reject_last_used_write();
`;
const ACCEPT_LAST_USED_WRITES = `
  DROP TRIGGER reject_last_used_write ON api_keys;
  DROP FUNCTION reject_last_used_write();
`;

interface IssuedKey {
  readonly tenantId: string;
  readonly id: string;
  readonly key: string;
  readonly createdAt: string;
}

interface ListedKey {
  readonly id: string;
  readonly last_used_at: string | null;
}

describe('api key last use', () => {
  let infrastructure: TestInfrastructure | undefined;
  let adminApp: NestFastifyApplication | undefined;

  beforeAll(async () => {
    infrastructure = await startTestInfrastructure();
    adminApp = await startApp();
  });

  afterAll(async () => {
    await adminApp?.close();
    await infrastructure?.stop();
  });

  function startedInfrastructure(): TestInfrastructure {
    if (!infrastructure) {
      throw new Error('test infrastructure did not start');
    }
    return infrastructure;
  }

  function admin(): NestFastifyApplication {
    if (!adminApp) {
      throw new Error('admin app did not start');
    }
    return adminApp;
  }

  function startApp(
    logLevel = 'silent',
    logs = new MemoryLogDestination(),
  ): Promise<NestFastifyApplication> {
    return createApp(startedInfrastructure().environment({ LOG_LEVEL: logLevel }), logs);
  }

  async function cacheAsAuthenticated(issued: IssuedKey, keyPrefix: string): Promise<void> {
    const entry = {
      kind: 'known',
      credential: {
        apiKeyId: issued.id,
        tenantId: issued.tenantId,
        keyPrefix,
        expiresAt: null,
        revokedAt: null,
        tenantStatus: 'active',
      },
    };
    const cacheKey = `auth:key:${createHash('sha256').update(issued.key).digest('hex')}`;
    await startedInfrastructure().redis.client.set(
      cacheKey,
      JSON.stringify(entry),
      'EX',
      AUTH_CACHE_TTL_SECONDS,
    );
  }

  async function issueKey(): Promise<IssuedKey & { keyPrefix: string }> {
    const tenant = await admin().inject({
      method: 'POST',
      url: '/admin/tenants',
      headers: ADMIN_HEADERS,
      payload: { name: `tenant-${randomUUID()}` },
    });
    const { id: tenantId } = tenant.json<{ id: string }>();
    const issued = await admin().inject({
      method: 'POST',
      url: `/admin/tenants/${tenantId}/api-keys`,
      headers: ADMIN_HEADERS,
      payload: {},
    });
    const { id, key, key_prefix, created_at } = issued.json<{
      id: string;
      key: string;
      key_prefix: string;
      created_at: string;
    }>();
    return { tenantId, id, key, keyPrefix: key_prefix, createdAt: created_at };
  }

  async function useKeyOnAnInstanceThatShutsDown(key: string): Promise<number> {
    const instance = await startApp();
    try {
      const response = await instance.inject({
        method: 'GET',
        url: '/v1/models',
        headers: { authorization: `Bearer ${key}` },
      });
      return response.statusCode;
    } finally {
      await instance.close();
    }
  }

  async function lastUsedAt({ tenantId, id }: IssuedKey): Promise<string | null | undefined> {
    const listed = await admin().inject({
      method: 'GET',
      url: `/admin/tenants/${tenantId}/api-keys`,
      headers: ADMIN_HEADERS,
    });
    return listed.json<{ data: ListedKey[] }>().data.find((apiKey) => apiKey.id === id)
      ?.last_used_at;
  }

  it('lists when a key was last used, writing it at most once per throttle window', async () => {
    const issued = await issueKey();
    expect(await lastUsedAt(issued)).toBeNull();

    expect(await useKeyOnAnInstanceThatShutsDown(issued.key)).toBe(200);
    const afterFirstUse = await lastUsedAt(issued);
    expect(await useKeyOnAnInstanceThatShutsDown(issued.key)).toBe(200);
    const afterSecondUse = await lastUsedAt(issued);

    expect(typeof afterFirstUse).toBe('string');
    expect(Date.parse(afterFirstUse ?? '')).toBeGreaterThanOrEqual(Date.parse(issued.createdAt));
    expect(afterSecondUse).toBe(afterFirstUse);
  });

  it('waits on shutdown for a last-use write still in flight after the response', async () => {
    const issued = await issueKey();
    await cacheAsAuthenticated(issued, issued.keyPrefix);
    const logs = new MemoryLogDestination();
    const instance = await startApp('warn', logs);

    await startedInfrastructure().redis.client.call(
      'CLIENT',
      'PAUSE',
      String(REDIS_WRITE_PAUSE_MS),
      'WRITE',
    );
    const response = await instance.inject({
      method: 'GET',
      url: '/v1/models',
      headers: { authorization: `Bearer ${issued.key}` },
    });
    await instance.close();

    expect(response.statusCode).toBe(200);
    expect(typeof (await lastUsedAt(issued))).toBe('string');
    expect(logs.entries().filter((entry) => Number(entry.level) >= WARN_LEVEL)).toEqual([]);
  });

  it('frees the throttle window when writing the last use fails, so the next call records it', async () => {
    const issued = await issueKey();
    const { database } = startedInfrastructure();

    await database.query(REJECT_LAST_USED_WRITES);
    try {
      expect(await useKeyOnAnInstanceThatShutsDown(issued.key)).toBe(200);
    } finally {
      await database.query(ACCEPT_LAST_USED_WRITES);
    }
    const afterFailedWrite = await lastUsedAt(issued);
    expect(await useKeyOnAnInstanceThatShutsDown(issued.key)).toBe(200);

    expect(afterFailedWrite).toBeNull();
    expect(typeof (await lastUsedAt(issued))).toBe('string');
  });
});
