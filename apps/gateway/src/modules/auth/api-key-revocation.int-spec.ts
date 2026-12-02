import { createHash, randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import OpenAI from 'openai';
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
const NO_CONTENT = 204;
const NOT_FOUND = 404;
const INFO_LEVEL = 30;
const WARN_LEVEL = 40;
const ISO_8601_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';
const MALFORMED_ID = 'not-a-uuid';
const API_KEY_NOT_FOUND_ERROR = {
  error: {
    message: 'No API key exists with this id.',
    type: 'invalid_request_error',
    param: null,
    code: null,
  },
};
const TENANT_NOT_FOUND_ERROR = {
  error: {
    message: 'No tenant exists with this id.',
    type: 'invalid_request_error',
    param: null,
    code: null,
  },
};
const ADMIN_HEADERS = { authorization: `Bearer ${TEST_ADMIN_API_KEY}` };

interface IssuedKey {
  readonly tenantId: string;
  readonly id: string;
  readonly key: string;
  readonly key_prefix: string;
}

function cacheKeyOf(apiKey: string): string {
  return `auth:key:${createHash('sha256').update(apiKey).digest('hex')}`;
}

describe('DELETE /admin/tenants/:tenantId/api-keys/:keyId', () => {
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

  function started(): TestInfrastructure {
    if (!infrastructure) {
      throw new Error('test infrastructure did not start');
    }
    return infrastructure;
  }

  function adminRequest(method: string, path: string, body?: unknown): Promise<Response> {
    const init: RequestInit =
      body === undefined
        ? { method, headers: ADMIN_HEADERS }
        : {
            method,
            headers: { ...ADMIN_HEADERS, 'content-type': 'application/json' },
            body: JSON.stringify(body),
          };
    return fetch(`${baseUrl}/admin/tenants${path}`, init);
  }

  async function issueKey(): Promise<IssuedKey> {
    const tenant = await adminRequest('POST', '', { name: `tenant-${randomUUID()}` });
    const { id: tenantId } = (await tenant.json()) as { id: string };
    const issued = await adminRequest('POST', `/${tenantId}/api-keys`, {});
    return { tenantId, ...((await issued.json()) as Omit<IssuedKey, 'tenantId'>) };
  }

  function revoke(tenantId: string, keyId: string): Promise<Response> {
    return adminRequest('DELETE', `/${tenantId}/api-keys/${keyId}`);
  }

  async function listedRevokedAt(tenantId: string, keyId: string): Promise<string | null> {
    const listed = await adminRequest('GET', `/${tenantId}/api-keys`);
    const { data } = (await listed.json()) as { data: { id: string; revoked_at: string | null }[] };
    const found = data.find((apiKey) => apiKey.id === keyId);
    if (!found) {
      throw new Error(`api key ${keyId} is not listed`);
    }
    return found.revoked_at;
  }

  async function whileRedisRefusesDel<T>(action: () => Promise<T>): Promise<T> {
    const { client } = started().redis;
    await client.call('ACL', 'SETUSER', 'default', '-del');
    try {
      return await action();
    } finally {
      await client.call('ACL', 'SETUSER', 'default', '+del');
    }
  }

  function sdk(apiKey: string): OpenAI {
    return new OpenAI({ baseURL: `${baseUrl}/v1`, apiKey, maxRetries: 0 });
  }

  async function listModelsError(apiKey: string): Promise<unknown> {
    return sdk(apiKey)
      .models.list()
      .then(
        () => undefined,
        (rejection: unknown) => rejection,
      );
  }

  it('cuts a cached key off on the very next call, without waiting for the cache to expire', async () => {
    const { tenantId, id, key } = await issueKey();
    await sdk(key).models.list();
    expect(await started().redis.client.get(cacheKeyOf(key))).not.toBeNull();

    const response = await revoke(tenantId, id);

    expect(response.status).toBe(NO_CONTENT);
    expect(await response.text()).toBe('');
    expect(await listModelsError(key)).toBeInstanceOf(OpenAI.AuthenticationError);
  });

  it('answers 204 again to a repeated revocation and keeps the first revocation time', async () => {
    const { tenantId, id } = await issueKey();

    const first = await revoke(tenantId, id);
    const revokedAt = await listedRevokedAt(tenantId, id);
    const second = await revoke(tenantId, id);

    expect([first.status, second.status]).toEqual([NO_CONTENT, NO_CONTENT]);
    expect(revokedAt).toMatch(ISO_8601_UTC);
    expect(await listedRevokedAt(tenantId, id)).toBe(revokedAt);
  });

  it.each<[string, (issued: IssuedKey, otherTenantId: string) => [string, string]]>([
    ['a key id that does not exist', ({ tenantId }) => [tenantId, UNKNOWN_ID]],
    ['a key id that is not a UUID', ({ tenantId }) => [tenantId, MALFORMED_ID]],
    ["another tenant's key", ({ id }, otherTenantId) => [otherTenantId, id]],
  ])('answers the same 404 to %s, leaving the key valid', async (_case, target) => {
    const issued = await issueKey();
    const { tenantId: otherTenantId } = await issueKey();

    const response = await revoke(...target(issued, otherTenantId));

    expect(response.status).toBe(NOT_FOUND);
    expect(await response.json()).toEqual(API_KEY_NOT_FOUND_ERROR);
    expect(await listedRevokedAt(issued.tenantId, issued.id)).toBeNull();
  });

  it('answers the tenant 404, as issuing and listing do, to a tenant id that is not a UUID', async () => {
    const issued = await issueKey();

    const response = await revoke(MALFORMED_ID, issued.id);

    expect(response.status).toBe(NOT_FOUND);
    expect(await response.json()).toEqual(TENANT_NOT_FOUND_ERROR);
    expect(await listedRevokedAt(issued.tenantId, issued.id)).toBeNull();
  });

  it('logs the revoked key by tenant, id and prefix, never the key nor its hash', async () => {
    const { tenantId, id, key, key_prefix } = await issueKey();
    const hash = createHash('sha256').update(key).digest();

    await revoke(tenantId, id);
    const written = logs.lines().join('\n');

    expect(logs.entries()).toContainEqual(
      expect.objectContaining({
        level: INFO_LEVEL,
        msg: 'api key revoked',
        tenant_id: tenantId,
        api_key_id: id,
        key_prefix,
      }),
    );
    expect(written).not.toContain(key);
    expect(written).not.toContain(hash.toString('hex'));
    expect(written).not.toContain(hash.toString('base64'));
  });

  it('still revokes and warns with the key id when Redis refuses to forget the cached key', async () => {
    const { tenantId, id, key } = await issueKey();
    const hashHex = createHash('sha256').update(key).digest('hex');

    const response = await whileRedisRefusesDel(() => revoke(tenantId, id));

    expect(response.status).toBe(NO_CONTENT);
    expect(await listedRevokedAt(tenantId, id)).toMatch(ISO_8601_UTC);
    expect(logs.entries()).toContainEqual(
      expect.objectContaining({
        level: WARN_LEVEL,
        msg: 'api key cache invalidation failed',
        tenant_id: tenantId,
        api_key_id: id,
      }),
    );
    expect(logs.lines().join('\n')).not.toContain(hashHex);
  });
});
