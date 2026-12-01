import { randomUUID } from 'node:crypto';
import OpenAI, { APIError } from 'openai';
import { z } from 'zod';

const DEFAULT_GATEWAY_URL = 'http://localhost:3000';
const ADMIN_API_KEY_VARIABLE = 'ADMIN_API_KEY';
const TENANT_NAME_PREFIX = 'ready-demo-';
const DEMO_KEY_NAME = 'ready-demo';
const HTTP_CREATED = 201;
const HTTP_NO_CONTENT = 204;
const HTTP_UNAUTHORIZED = 401;
const INVALID_API_KEY_CODE = 'invalid_api_key';
const EXIT_FAILURE = 1;

const createdTenantSchema = z.object({ id: z.string(), name: z.string() });
const issuedKeySchema = z.object({ id: z.string(), key: z.string(), key_prefix: z.string() });

type CreatedTenant = z.infer<typeof createdTenantSchema>;
type IssuedKey = z.infer<typeof issuedKeySchema>;

interface StepOutcome<TValue> {
  readonly value: TValue;
  readonly detail: string;
}

class DemoStepFailed extends Error {
  override readonly name = 'DemoStepFailed';
}

class DemoAborted extends Error {
  override readonly name = 'DemoAborted';
}

class AdminClient {
  private readonly gatewayUrl: string;
  private readonly adminKey: string;

  constructor(gatewayUrl: string, adminKey: string) {
    this.gatewayUrl = gatewayUrl;
    this.adminKey = adminKey;
  }

  async createTenant(name: string): Promise<CreatedTenant> {
    const body = await this.send('POST', '/admin/tenants', HTTP_CREATED, { name });
    return createdTenantSchema.parse(body);
  }

  async issueKey(tenantId: string): Promise<IssuedKey> {
    const path = `/admin/tenants/${tenantId}/api-keys`;
    const body = await this.send('POST', path, HTTP_CREATED, { name: DEMO_KEY_NAME });
    return issuedKeySchema.parse(body);
  }

  async revokeKey(tenantId: string, keyId: string): Promise<void> {
    await this.send('DELETE', `/admin/tenants/${tenantId}/api-keys/${keyId}`, HTTP_NO_CONTENT);
  }

  private async send(
    method: string,
    path: string,
    expectedStatus: number,
    body?: object,
  ): Promise<unknown> {
    const response = await fetch(new URL(path, this.gatewayUrl), {
      method,
      headers: {
        authorization: `Bearer ${this.adminKey}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (response.status !== expectedStatus) {
      throw new DemoStepFailed(
        `${method} ${path} answered ${String(response.status)}: ${await response.text()}`,
      );
    }
    return expectedStatus === HTTP_NO_CONTENT ? undefined : response.json();
  }
}

function sdkWith(gatewayUrl: string, apiKey: string): OpenAI {
  return new OpenAI({ baseURL: new URL('/v1', gatewayUrl).href, apiKey, maxRetries: 0 });
}

async function listModels(sdk: OpenAI): Promise<StepOutcome<undefined>> {
  const page = await sdk.models.list();
  return {
    value: undefined,
    detail: `${String(page.data.length)} models (the list stays empty until E4)`,
  };
}

function isApiError(error: unknown): error is APIError {
  return error instanceof APIError;
}

async function listModelsRefused(sdk: OpenAI): Promise<StepOutcome<undefined>> {
  try {
    await sdk.models.list();
  } catch (error) {
    if (!isApiError(error)) {
      throw error;
    }
    const detail = `${error.constructor.name} status=${String(error.status)} code=${String(error.code)}`;
    if (error.status !== HTTP_UNAUTHORIZED || error.code !== INVALID_API_KEY_CODE) {
      throw new DemoStepFailed(`expected 401 ${INVALID_API_KEY_CODE}, got ${detail}`);
    }
    return { value: undefined, detail };
  }
  throw new DemoStepFailed('expected AuthenticationError, the revoked key still lists models');
}

function errorName(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

async function step<TValue>(
  name: string,
  action: () => Promise<StepOutcome<TValue>>,
): Promise<TValue> {
  try {
    const { value, detail } = await action();
    process.stdout.write(`PASS  ${name}: ${detail}\n`);
    return value;
  } catch (error) {
    process.stdout.write(`FAIL  ${name}: ${errorName(error)}\n`);
    throw new DemoAborted(name);
  }
}

async function runDemo(gatewayUrl: string, adminKey: string): Promise<void> {
  const admin = new AdminClient(gatewayUrl, adminKey);
  process.stdout.write(`Portunus gateway -> ${gatewayUrl}\n`);

  const tenant = await step('admin creates a tenant', async () => {
    const created = await admin.createTenant(`${TENANT_NAME_PREFIX}${randomUUID()}`);
    return { value: created, detail: `201 id=${created.id} name=${created.name}` };
  });
  const issued = await step('admin issues an api key', async () => {
    const key = await admin.issueKey(tenant.id);
    return {
      value: key,
      detail: `201 id=${key.id} key_prefix=${key.key_prefix} (the full key is shown only once and not printed)`,
    };
  });
  const sdk = sdkWith(gatewayUrl, issued.key);
  await step('SDK models.list() with the key', () => listModels(sdk));
  await step('admin revokes the key', async () => {
    await admin.revokeKey(tenant.id, issued.id);
    return { value: undefined, detail: '204' };
  });
  await step('SDK models.list() with the revoked key', () => listModelsRefused(sdk));
  process.stdout.write('ready: tenant created, key authenticated, revoked key refused\n');
}

function adminKeyFromEnvironment(): string {
  const adminKey = process.env[ADMIN_API_KEY_VARIABLE];
  if (adminKey === undefined || adminKey === '') {
    throw new DemoStepFailed(
      `${ADMIN_API_KEY_VARIABLE} is not set: export it or add it to apps/gateway/.env`,
    );
  }
  return adminKey;
}

function reportAbort(error: unknown): void {
  if (!(error instanceof DemoAborted)) {
    process.stderr.write(`demo aborted: ${errorName(error)}\n`);
  }
  process.exitCode = EXIT_FAILURE;
}

Promise.resolve()
  .then(() => runDemo(process.argv[2] ?? DEFAULT_GATEWAY_URL, adminKeyFromEnvironment()))
  .catch(reportAbort);
