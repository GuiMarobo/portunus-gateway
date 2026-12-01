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

const LOOPBACK = '127.0.0.1';
const EPHEMERAL_PORT = 0;
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ISO_8601_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const API_KEY_FORMAT = /^ptn_[0-9A-Za-z]{43}$/;
const KEY_PREFIX_LENGTH = 12;
const FAR_FUTURE = '2099-01-01T00:00:00.000Z';
const LONG_AGO = '2000-01-01T00:00:00.000Z';
const UNKNOWN_TENANT_ID = '00000000-0000-4000-8000-000000000000';
const MALFORMED_TENANT_ID = 'not-a-uuid';
const ANY_MESSAGE: unknown = expect.any(String);
const ANY_UUID_V7: unknown = expect.stringMatching(UUID_V7);
const ANY_ISO_8601_UTC: unknown = expect.stringMatching(ISO_8601_UTC);
const ADMIN_HEADERS = {
  authorization: `Bearer ${TEST_ADMIN_API_KEY}`,
  'content-type': 'application/json',
};

interface IssuedKeyBody {
  readonly id: string;
  readonly key: string;
  readonly created_at: string;
}

interface ApiKeyRow {
  readonly key_hash: Buffer;
  readonly key_prefix: string;
}

function sha256(text: string): Buffer {
  return createHash('sha256').update(text).digest();
}

describe('/admin/tenants/:tenantId/api-keys', () => {
  let infrastructure: TestInfrastructure | undefined;
  let app: NestFastifyApplication | undefined;
  let baseUrl: string;
  const logs = new MemoryLogDestination();

  beforeAll(async () => {
    infrastructure = await startTestInfrastructure();
    app = await createApp(infrastructure.environment({ LOG_LEVEL: 'info' }), logs);
    await app.listen(EPHEMERAL_PORT, LOOPBACK);
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app?.close();
    await infrastructure?.stop();
  });

  async function createTenant(): Promise<string> {
    const response = await fetch(`${baseUrl}/admin/tenants`, {
      method: 'POST',
      headers: ADMIN_HEADERS,
      body: JSON.stringify({ name: `tenant-${randomUUID()}` }),
    });
    return ((await response.json()) as { id: string }).id;
  }

  function issueKey(tenantId: string, body: unknown): Promise<Response> {
    return fetch(`${baseUrl}/admin/tenants/${tenantId}/api-keys`, {
      method: 'POST',
      headers: ADMIN_HEADERS,
      body: JSON.stringify(body),
    });
  }

  function listKeys(tenantId: string): Promise<Response> {
    return fetch(`${baseUrl}/admin/tenants/${tenantId}/api-keys`, { headers: ADMIN_HEADERS });
  }

  function storedKeys(apiKeyId: string): Promise<ApiKeyRow[]> {
    if (!infrastructure) {
      throw new Error('database not started');
    }
    return infrastructure.database.query<ApiKeyRow>('SELECT * FROM api_keys WHERE id = $1', [
      apiKeyId,
    ]);
  }

  it.each([
    ['a name and an expiration', { name: 'ci', expires_at: FAR_FUTURE }, 'ci', FAR_FUTURE],
    ['an empty body', {}, null, null],
  ])(
    'issues a key with %s, answering 201 with the full key once',
    async (_case, body, name, expiresAt) => {
      const response = await issueKey(await createTenant(), body);
      const issued = (await response.json()) as IssuedKeyBody;

      expect(response.status).toBe(201);
      expect(issued).toEqual({
        id: ANY_UUID_V7,
        key: expect.stringMatching(API_KEY_FORMAT) as unknown,
        key_prefix: issued.key.slice(0, KEY_PREFIX_LENGTH),
        name,
        expires_at: expiresAt,
        created_at: ANY_ISO_8601_UTC,
      });
    },
  );

  it('forbids any cache from storing the response that carries the full key', async () => {
    const response = await issueKey(await createTenant(), {});

    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('issues a key with no request body at all, as both fields are optional', async () => {
    const response = await fetch(`${baseUrl}/admin/tenants/${await createTenant()}/api-keys`, {
      method: 'POST',
      headers: { authorization: ADMIN_HEADERS.authorization },
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ name: null, expires_at: null });
  });

  it('stores the SHA-256 of the returned key and never the key itself', async () => {
    const response = await issueKey(await createTenant(), {});
    const issued = (await response.json()) as IssuedKeyBody;

    const rows = await storedKeys(issued.id);

    expect(rows).toEqual([
      expect.objectContaining({
        key_hash: sha256(issued.key),
        key_prefix: issued.key.slice(0, KEY_PREFIX_LENGTH),
      }),
    ]);
    expect(JSON.stringify(rows)).not.toContain(issued.key);
  });

  it.each([
    ['expires_at is in the past', { expires_at: LONG_AGO }],
    ['expires_at is not an ISO 8601 date-time', { expires_at: 'tomorrow' }],
  ])('answers 400 pointing at expires_at when %s', async (_case, body) => {
    const response = await issueKey(await createTenant(), body);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: {
        message: ANY_MESSAGE,
        type: 'invalid_request_error',
        param: 'expires_at',
        code: null,
      },
    });
  });

  it.each([
    ['does not exist', UNKNOWN_TENANT_ID],
    ['is not a UUID', MALFORMED_TENANT_ID],
  ])('answers 404 when issuing for a tenant id that %s', async (_case, tenantId) => {
    const response = await issueKey(tenantId, {});

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { message: ANY_MESSAGE, type: 'invalid_request_error', param: null, code: null },
    });
  });

  it("lists only the tenant's keys, as metadata without the key or its hash", async () => {
    const tenantId = await createTenant();
    const issued = (await (
      await issueKey(tenantId, { name: 'ci', expires_at: FAR_FUTURE })
    ).json()) as IssuedKeyBody;
    await issueKey(await createTenant(), {});

    const response = await listKeys(tenantId);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      object: 'list',
      data: [
        {
          id: issued.id,
          key_prefix: issued.key.slice(0, KEY_PREFIX_LENGTH),
          name: 'ci',
          created_at: issued.created_at,
          expires_at: FAR_FUTURE,
          revoked_at: null,
          last_used_at: null,
        },
      ],
    });
  });

  it('lists no keys for a tenant that has none', async () => {
    const response = await listKeys(await createTenant());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ object: 'list', data: [] });
  });

  it.each([
    ['does not exist', UNKNOWN_TENANT_ID],
    ['is not a UUID', MALFORMED_TENANT_ID],
  ])('answers 404 when listing for a tenant id that %s', async (_case, tenantId) => {
    const response = await listKeys(tenantId);

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { message: ANY_MESSAGE, type: 'invalid_request_error', param: null, code: null },
    });
  });

  it('logs the issued key by tenant, id and prefix, never the key nor its hash', async () => {
    const tenantId = await createTenant();
    const issued = (await (await issueKey(tenantId, {})).json()) as IssuedKeyBody;
    const hash = sha256(issued.key);

    const written = logs.lines().join('\n');

    expect(logs.entries()).toContainEqual(
      expect.objectContaining({
        msg: 'api key issued',
        tenant_id: tenantId,
        api_key_id: issued.id,
        key_prefix: issued.key.slice(0, KEY_PREFIX_LENGTH),
      }),
    );
    expect(written).not.toContain(issued.key);
    expect(written).not.toContain(hash.toString('hex'));
    expect(written).not.toContain(hash.toString('base64'));
  });
});
