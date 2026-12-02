import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { startTestDatabase, type TestDatabase } from '@portunus/database/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.factory';
import { MemoryLogDestination } from '../../testing/memory-log-destination';
import { TEST_ADMIN_API_KEY, testEnvironment } from '../../testing/test-environment';

const LOOPBACK = '127.0.0.1';
const EPHEMERAL_PORT = 0;
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ECHO_MARKER = 'echo-marker';
const MAX_NAME_LENGTH = 200;
const ISO_8601_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const ANY_UUID_V7: unknown = expect.stringMatching(UUID_V7);
const ANY_ISO_8601_UTC: unknown = expect.stringMatching(ISO_8601_UTC);
const ANY_MESSAGE: unknown = expect.any(String);
const ADMIN_CREDENTIAL = { authorization: `Bearer ${TEST_ADMIN_API_KEY}` };
const NO_CREDENTIAL = {};

describe('POST /admin/tenants', () => {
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

  function createTenant(
    body: unknown,
    credentialHeaders: Record<string, string> = ADMIN_CREDENTIAL,
  ): Promise<Response> {
    return fetch(`${baseUrl}/admin/tenants`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...credentialHeaders },
      body: JSON.stringify(body),
    });
  }

  function uniqueName(): string {
    return `tenant-${randomUUID()}`;
  }

  it('creates an active tenant and answers 201 with its public fields', async () => {
    const name = uniqueName();

    const response = await createTenant({ name });

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      id: ANY_UUID_V7,
      name,
      status: 'active',
      created_at: ANY_ISO_8601_UTC,
    });
  });

  it('accepts a name of exactly 200 characters', async () => {
    const name = uniqueName().padEnd(MAX_NAME_LENGTH, 'x');

    const response = await createTenant({ name });

    expect(response.status).toBe(201);
  });

  it('stores the name without surrounding spaces, so a padded copy is taken', async () => {
    const name = uniqueName();

    const created = await createTenant({ name: `  ${name}  ` });
    const duplicate = await createTenant({ name });

    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ name });
    expect(duplicate.status).toBe(409);
  });

  it.each([
    ['name is missing', {}, 'name'],
    ['name is not a string', { name: [ECHO_MARKER] }, 'name'],
    ['name is empty', { name: '' }, 'name'],
    ['name is only spaces', { name: '   ' }, 'name'],
    ['name is longer than 200 characters', { name: 'a'.repeat(MAX_NAME_LENGTH + 1) }, 'name'],
    ['the body is not an object', [ECHO_MARKER], null],
  ])('answers 400 pointing at the field when %s', async (_case, body, param) => {
    const response = await createTenant(body);
    const text = await response.text();

    expect(response.status).toBe(400);
    expect(JSON.parse(text)).toEqual({
      error: { message: ANY_MESSAGE, type: 'invalid_request_error', param, code: null },
    });
    expect(text).not.toContain(ECHO_MARKER);
  });

  it('answers 409 in the OpenAI format when the name is already taken', async () => {
    const name = uniqueName();
    await createTenant({ name });

    const response = await createTenant({ name });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: {
        message: ANY_MESSAGE,
        type: 'invalid_request_error',
        param: null,
        code: 'conflict',
      },
    });
  });

  it('answers 401 in the OpenAI format without the admin credential', async () => {
    const response = await createTenant({ name: uniqueName() }, NO_CREDENTIAL);

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: {
        message: ANY_MESSAGE,
        type: 'invalid_request_error',
        param: null,
        code: 'invalid_api_key',
      },
    });
  });

  it('creates only one tenant when two requests race for the same name', async () => {
    const name = uniqueName();

    const responses = await Promise.all([createTenant({ name }), createTenant({ name })]);

    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
  });
});
