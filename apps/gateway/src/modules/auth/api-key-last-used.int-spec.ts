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

  function startApp(): Promise<NestFastifyApplication> {
    return createApp(
      startedInfrastructure().environment({ LOG_LEVEL: 'silent' }),
      new MemoryLogDestination(),
    );
  }

  async function issueKey(): Promise<IssuedKey> {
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
    const { id, key, created_at } = issued.json<{ id: string; key: string; created_at: string }>();
    return { tenantId, id, key, createdAt: created_at };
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
});
