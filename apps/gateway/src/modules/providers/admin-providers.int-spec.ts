import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { startTestDatabase, type TestDatabase } from '@portunus/database/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.factory';
import { MemoryLogDestination } from '../../testing/memory-log-destination';
import { TEST_ADMIN_API_KEY, testEnvironment } from '../../testing/test-environment';

const LOOPBACK = '127.0.0.1';
const EPHEMERAL_PORT = 0;
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ISO_8601_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const ANY_UUID_V7: unknown = expect.stringMatching(UUID_V7);
const ANY_ISO_8601_UTC: unknown = expect.stringMatching(ISO_8601_UTC);
const ADMIN_CREDENTIAL = { authorization: `Bearer ${TEST_ADMIN_API_KEY}` };
const NO_CREDENTIAL = {};

describe('GET /admin/providers', () => {
  let database: TestDatabase | undefined;
  let app: NestFastifyApplication | undefined;
  let baseUrl: string;

  beforeAll(async () => {
    database = await startTestDatabase();
    app = await createApp(
      testEnvironment({ DATABASE_URL: database.url, LOG_LEVEL: 'silent' }),
      new MemoryLogDestination(),
    );
    await app.listen(EPHEMERAL_PORT, LOOPBACK);
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app?.close();
    await database?.stop();
  });

  function listProviders(credentialHeaders: Record<string, string>): Promise<Response> {
    return fetch(`${baseUrl}/admin/providers`, { headers: credentialHeaders });
  }

  it('lists the catalog providers by slug, saying which ones this mock-only instance configures', async () => {
    const response = await listProviders(ADMIN_CREDENTIAL);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      object: 'list',
      data: [
        { id: ANY_UUID_V7, slug: 'mock', configured: true, created_at: ANY_ISO_8601_UTC },
        { id: ANY_UUID_V7, slug: 'openai', configured: false, created_at: ANY_ISO_8601_UTC },
      ],
    });
  });

  it('answers 401 without the admin credential', async () => {
    const response = await listProviders(NO_CREDENTIAL);

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { code: 'invalid_api_key' } });
  });
});
