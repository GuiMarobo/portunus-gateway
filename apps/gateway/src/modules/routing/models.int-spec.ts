import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import OpenAI from 'openai';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.factory';
import { MemoryLogDestination } from '../../testing/memory-log-destination';
import { TEST_ADMIN_API_KEY } from '../../testing/test-environment';
import {
  startTestInfrastructure,
  type TestInfrastructure,
} from '../../testing/test-infrastructure';

const LOOPBACK = '127.0.0.1';
const EPHEMERAL_PORT = 0;
const ADMIN_HEADERS = {
  authorization: `Bearer ${TEST_ADMIN_API_KEY}`,
  'content-type': 'application/json',
};
const NEW_YEAR_2026 = '2026-01-01T00:00:00.000Z';
const NEW_YEAR_2026_LAST_MILLISECOND = '2026-01-01T00:00:00.999Z';
const NEW_YEAR_2026_UNIX_SECONDS = 1767225600;

describe('GET /v1/models', () => {
  let infrastructure: TestInfrastructure | undefined;
  let app: NestFastifyApplication | undefined;
  let baseUrl: string;
  let tenantKey: string;

  beforeAll(async () => {
    infrastructure = await startTestInfrastructure();
    app = await createApp(
      infrastructure.environment({ LOG_LEVEL: 'silent' }),
      new MemoryLogDestination(),
    );
    await app.listen(EPHEMERAL_PORT, LOOPBACK);
    baseUrl = await app.getUrl();
    tenantKey = await issueTenantKey();
  });

  beforeEach(async () => {
    await execute('DELETE FROM model_aliases', []);
  });

  afterAll(async () => {
    await app?.close();
    await infrastructure?.stop();
  });

  async function execute(text: string, values: unknown[]): Promise<void> {
    if (infrastructure === undefined) {
      throw new Error('test infrastructure did not start');
    }
    await infrastructure.database.query(text, values);
  }

  async function adminPost(path: string, body: object): Promise<{ id: string; key: string }> {
    const response = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: ADMIN_HEADERS,
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(`admin call ${path} failed: ${String(response.status)}`);
    }
    return (await response.json()) as { id: string; key: string };
  }

  async function issueTenantKey(): Promise<string> {
    const tenant = await adminPost('/admin/tenants', { name: `tenant-${randomUUID()}` });
    const { key } = await adminPost(`/admin/tenants/${tenant.id}/api-keys`, {});
    return key;
  }

  async function createAliasCreatedAt(name: string, createdAt: string): Promise<void> {
    await adminPost('/admin/aliases', {
      name,
      targets: [{ provider: 'mock', model: 'mock-small' }],
    });
    await execute('UPDATE model_aliases SET created_at = $2 WHERE name = $1', [name, createdAt]);
  }

  function sdk(): OpenAI {
    return new OpenAI({ baseURL: `${baseUrl}/v1`, apiKey: tenantKey, maxRetries: 0 });
  }

  it('lists each alias as a model owned by portunus, created in whole Unix seconds', async () => {
    await createAliasCreatedAt('rapido', NEW_YEAR_2026);
    await createAliasCreatedAt('inteligente', NEW_YEAR_2026_LAST_MILLISECOND);

    const models = await sdk().models.list();

    expect(models.data).toEqual([
      {
        id: 'inteligente',
        object: 'model',
        created: NEW_YEAR_2026_UNIX_SECONDS,
        owned_by: 'portunus',
      },
      { id: 'rapido', object: 'model', created: NEW_YEAR_2026_UNIX_SECONDS, owned_by: 'portunus' },
    ]);
  });

  it('answers an empty list when no alias exists', async () => {
    const models = await sdk().models.list();

    expect(models.data).toEqual([]);
  });
});
