import { createHash, randomUUID } from 'node:crypto';
import { Controller, Get, Module } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import OpenAI from 'openai';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.factory';
import { FixedClock } from '../../testing/fixed-clock';
import { isCompletedRequestLine, MemoryLogDestination } from '../../testing/memory-log-destination';
import { TEST_ADMIN_API_KEY } from '../../testing/test-environment';
import {
  startTestInfrastructure,
  type TestInfrastructure,
} from '../../testing/test-infrastructure';
import type { AuthenticatedTenant } from './domain/authenticated-tenant';
import { CurrentTenant } from './presentation/current-tenant.decorator';

const LOOPBACK = '127.0.0.1';
const EPHEMERAL_PORT = 0;
const ONE_HOUR_MS = 60 * 60 * 1000;
const TWO_HOURS_MS = 2 * ONE_HOUR_MS;
const INVALID_API_KEY_ERROR = {
  message: 'Invalid API key. Send it as Authorization: Bearer <api key>.',
  type: 'invalid_request_error',
  param: null,
  code: 'invalid_api_key',
};
const ADMIN_HEADERS = {
  authorization: `Bearer ${TEST_ADMIN_API_KEY}`,
  'content-type': 'application/json',
};

@Controller('v1/tenant-probe')
class TenantProbeController {
  @Get()
  echo(@CurrentTenant() tenant: AuthenticatedTenant): AuthenticatedTenant {
    return tenant;
  }
}

@Module({ controllers: [TenantProbeController] })
class TenantProbeModule {}

interface IssuedKey {
  readonly id: string;
  readonly key: string;
  readonly key_prefix: string;
}

describe('tenant api key authentication on /v1', () => {
  let infrastructure: TestInfrastructure | undefined;
  let app: NestFastifyApplication | undefined;
  let twoHoursLaterApp: NestFastifyApplication | undefined;
  let baseUrl: string;
  let twoHoursLaterUrl: string;
  const logs = new MemoryLogDestination();

  beforeAll(async () => {
    infrastructure = await startTestInfrastructure();
    const environment = infrastructure.environment({ LOG_LEVEL: 'info' });
    app = await createApp(environment, logs, { additionalModules: [TenantProbeModule] });
    await app.listen(EPHEMERAL_PORT, LOOPBACK);
    baseUrl = await app.getUrl();
    twoHoursLaterApp = await createApp(environment, new MemoryLogDestination(), {
      clock: new FixedClock(new Date(Date.now() + TWO_HOURS_MS)),
    });
    await twoHoursLaterApp.listen(EPHEMERAL_PORT, LOOPBACK);
    twoHoursLaterUrl = await twoHoursLaterApp.getUrl();
  });

  afterAll(async () => {
    await twoHoursLaterApp?.close();
    await app?.close();
    await infrastructure?.stop();
  });

  async function execute(text: string, values: unknown[]): Promise<void> {
    if (!infrastructure) {
      throw new Error('database not started');
    }
    await infrastructure.database.query(text, values);
  }

  function sdk(apiKey: string, url: string = baseUrl): OpenAI {
    return new OpenAI({ baseURL: `${url}/v1`, apiKey, maxRetries: 0 });
  }

  async function createTenant(): Promise<string> {
    const response = await fetch(`${baseUrl}/admin/tenants`, {
      method: 'POST',
      headers: ADMIN_HEADERS,
      body: JSON.stringify({ name: `tenant-${randomUUID()}` }),
    });
    return ((await response.json()) as { id: string }).id;
  }

  function sdkWithoutAuthorization(query: Record<string, string> = {}): OpenAI {
    return new OpenAI({
      baseURL: `${baseUrl}/v1`,
      apiKey: 'unused',
      defaultHeaders: { authorization: null },
      defaultQuery: query,
      maxRetries: 0,
    });
  }

  async function validKey(): Promise<IssuedKey> {
    return issueKey(await createTenant());
  }

  async function issueKey(tenantId: string, body: object = {}): Promise<IssuedKey> {
    const response = await fetch(`${baseUrl}/admin/tenants/${tenantId}/api-keys`, {
      method: 'POST',
      headers: ADMIN_HEADERS,
      body: JSON.stringify(body),
    });
    return (await response.json()) as IssuedKey;
  }

  it('lets the official SDK list models with a valid tenant key', async () => {
    const { key } = await issueKey(await createTenant());

    const models = await sdk(key).models.list();

    expect(models.data).toEqual([]);
    expect(await sdk(key).get('/models')).toEqual({ object: 'list', data: [] });
  });

  it('hands the authenticated tenant to the controller', async () => {
    const tenantId = await createTenant();
    const { id, key, key_prefix } = await issueKey(tenantId);

    const tenant = await sdk(key).get('/tenant-probe');

    expect(tenant).toEqual({ tenantId, apiKeyId: id, keyPrefix: key_prefix });
  });

  it('refuses a valid tenant key on the admin routes', async () => {
    const { key } = await validKey();

    const response = await fetch(`${baseUrl}/admin/tenants`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: `tenant-${randomUUID()}` }),
    });

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { code: 'invalid_api_key' } });
  });

  it.each<[string, () => Promise<OpenAI>]>([
    ['no Authorization header', () => Promise.resolve(sdkWithoutAuthorization())],
    [
      'a key that is not in the api key format',
      () => Promise.resolve(sdk('sk-not-a-portunus-key')),
    ],
    [
      'a well-formed key that was never issued',
      () => Promise.resolve(sdk(`ptn_${'A'.repeat(43)}`)),
    ],
    [
      'a revoked key',
      async () => {
        const { id, key } = await validKey();
        await execute('UPDATE api_keys SET revoked_at = now() WHERE id = $1', [id]);
        return sdk(key);
      },
    ],
    [
      'a key expired by the injected clock',
      async () => {
        const expiresAt = new Date(Date.now() + ONE_HOUR_MS).toISOString();
        const { key } = await issueKey(await createTenant(), { expires_at: expiresAt });
        return sdk(key, twoHoursLaterUrl);
      },
    ],
    [
      'a key of a suspended tenant',
      async () => {
        const tenantId = await createTenant();
        const { key } = await issueKey(tenantId);
        await execute("UPDATE tenants SET status = 'suspended' WHERE id = $1", [tenantId]);
        return sdk(key);
      },
    ],
    [
      'a valid key sent in the query string',
      async () => sdkWithoutAuthorization({ api_key: (await validKey()).key }),
    ],
    ['the admin credential', () => Promise.resolve(sdk(TEST_ADMIN_API_KEY))],
  ])('answers 401 invalid_api_key to %s', async (_case, clientFor) => {
    const client = await clientFor();

    const error = await client.models.list().then(
      () => undefined,
      (rejection: unknown) => rejection,
    );

    expect(error).toBeInstanceOf(OpenAI.AuthenticationError);
    expect(error).toMatchObject({ status: 401, error: INVALID_API_KEY_ERROR });
  });

  it('logs a refusal with its reason and key prefix, never the key nor its hash', async () => {
    const { id, key, key_prefix } = await validKey();
    await execute('UPDATE api_keys SET revoked_at = now() WHERE id = $1', [id]);
    const hash = createHash('sha256').update(key).digest();

    await sdk(key)
      .models.list()
      .catch(() => undefined);

    expect(logs.entries()).toContainEqual(
      expect.objectContaining({
        msg: 'authentication rejected',
        reason: 'revoked',
        key_prefix,
      }),
    );
    const written = logs.lines().join('\n');
    expect(written).not.toContain(key);
    expect(written).not.toContain(hash.toString('hex'));
    expect(written).not.toContain(hash.toString('base64'));
  });

  it('tags the request log context with the authenticated tenant_id', async () => {
    const tenantId = await createTenant();
    const { key } = await issueKey(tenantId);
    const requestId = `tenant-context-${randomUUID()}`;

    await sdk(key).get('/models', { headers: { 'x-request-id': requestId } });
    const completed = await logs.waitForLine(
      (line) => line.includes(requestId) && isCompletedRequestLine(line),
    );

    expect(JSON.parse(completed)).toMatchObject({ request_id: requestId, tenant_id: tenantId });
  });
});
