import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { startTestDatabase, type TestDatabase } from '@portunus/database/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.factory';
import { MemoryLogDestination } from '../../testing/memory-log-destination';
import { TEST_ADMIN_API_KEY, testEnvironment } from '../../testing/test-environment';
import { ALIAS_REPOSITORY, type AliasRepository } from './domain/alias.repository';
import { UnknownProviderError } from './domain/unknown-provider.error';

const LOOPBACK = '127.0.0.1';
const EPHEMERAL_PORT = 0;
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ISO_8601_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const ANY_UUID_V7: unknown = expect.stringMatching(UUID_V7);
const ANY_ISO_8601_UTC: unknown = expect.stringMatching(ISO_8601_UTC);
const ANY_MESSAGE: unknown = expect.any(String);
const ADMIN_CREDENTIAL = { authorization: `Bearer ${TEST_ADMIN_API_KEY}` };
const NO_CREDENTIAL = {};
const MAX_NAME_LENGTH = 64;
const MAX_TARGETS = 5;
const TWO_TARGETS = [
  { provider: 'mock', model: 'mock-small' },
  { provider: 'mock', model: 'mock-large' },
];
const REPLACEMENT_TARGETS = [
  { provider: 'mock', model: 'mock-medium' },
  { provider: 'mock', model: 'mock-small' },
  { provider: 'mock', model: 'mock-tiny' },
];
const PAST_TIMESTAMP = '2026-01-01T00:00:00.000Z';

describe('/admin/aliases', () => {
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

  function createAlias(
    body: unknown,
    credentialHeaders: Record<string, string> = ADMIN_CREDENTIAL,
  ): Promise<Response> {
    return fetch(`${baseUrl}/admin/aliases`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...credentialHeaders },
      body: JSON.stringify(body),
    });
  }

  function getAliases(
    path = '',
    credentialHeaders: Record<string, string> = ADMIN_CREDENTIAL,
  ): Promise<Response> {
    return fetch(`${baseUrl}/admin/aliases${path}`, { headers: credentialHeaders });
  }

  function replaceTargets(
    name: string,
    body: unknown,
    credentialHeaders: Record<string, string> = ADMIN_CREDENTIAL,
  ): Promise<Response> {
    return fetch(`${baseUrl}/admin/aliases/${name}/targets`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', ...credentialHeaders },
      body: JSON.stringify(body),
    });
  }

  function deleteAlias(
    name: string,
    credentialHeaders: Record<string, string> = ADMIN_CREDENTIAL,
  ): Promise<Response> {
    return fetch(`${baseUrl}/admin/aliases/${name}`, {
      method: 'DELETE',
      headers: credentialHeaders,
    });
  }

  function aliasRepository(): AliasRepository {
    if (app === undefined) {
      throw new Error('gateway app did not start');
    }
    return app.get<AliasRepository>(ALIAS_REPOSITORY, { strict: false });
  }

  async function createBackdatedAlias(name: string): Promise<void> {
    await createAlias({ name, targets: TWO_TARGETS });
    await database?.query(
      'UPDATE model_aliases SET created_at = $2, updated_at = $2 WHERE name = $1',
      [name, PAST_TIMESTAMP],
    );
  }

  function targetsOf(count: number): { provider: string; model: string }[] {
    return Array.from({ length: count }, (_, index) => ({
      provider: 'mock',
      model: `mock-model-${String(index)}`,
    }));
  }

  function uniqueName(): string {
    return `alias-${randomUUID()}`;
  }

  it('creates an alias whose targets read back in the order they were sent', async () => {
    const name = uniqueName();
    const expectedAlias = {
      id: ANY_UUID_V7,
      name,
      targets: TWO_TARGETS,
      created_at: ANY_ISO_8601_UTC,
      updated_at: ANY_ISO_8601_UTC,
    };

    const created = await createAlias({ name, targets: TWO_TARGETS });
    const fetched = await getAliases(`/${name}`);
    const listed = await getAliases();

    expect(created.status).toBe(201);
    expect(await created.json()).toEqual(expectedAlias);
    expect(fetched.status).toBe(200);
    expect(await fetched.json()).toEqual(expectedAlias);
    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual({
      object: 'list',
      data: expect.arrayContaining([expectedAlias]) as unknown,
    });
  });

  it('answers 409 in the OpenAI format when the name is already taken', async () => {
    const name = uniqueName();
    await createAlias({ name, targets: TWO_TARGETS });

    const response = await createAlias({ name, targets: TWO_TARGETS });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: { message: ANY_MESSAGE, type: 'invalid_request_error', param: null, code: 'conflict' },
    });
  });

  it('creates only one alias when two requests race for the same name', async () => {
    const name = uniqueName();

    const responses = await Promise.all([
      createAlias({ name, targets: TWO_TARGETS }),
      createAlias({ name, targets: TWO_TARGETS }),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
  });

  it('accepts a name of 64 characters with 5 targets', async () => {
    const name = uniqueName().padEnd(MAX_NAME_LENGTH, 'x');

    const response = await createAlias({ name, targets: targetsOf(MAX_TARGETS) });

    expect(response.status).toBe(201);
  });

  it.each([
    ['the name has an uppercase letter', { name: 'Fast', targets: TWO_TARGETS }, 'name'],
    ['the name starts with a hyphen', { name: '-fast', targets: TWO_TARGETS }, 'name'],
    [
      'the name is longer than 64 characters',
      { name: 'a'.repeat(MAX_NAME_LENGTH + 1), targets: TWO_TARGETS },
      'name',
    ],
    ['targets is missing', { name: 'fast' }, 'targets'],
    ['targets is empty', { name: 'fast', targets: [] }, 'targets'],
    [
      'there are more than 5 targets',
      { name: 'fast', targets: targetsOf(MAX_TARGETS + 1) },
      'targets',
    ],
    [
      'a target model is empty',
      { name: 'fast', targets: [{ provider: 'mock', model: '' }] },
      'targets.0.model',
    ],
  ])('answers 400 pointing at the field when %s', async (_case, body, param) => {
    const response = await createAlias(body);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: { message: ANY_MESSAGE, type: 'invalid_request_error', param, code: null },
    });
  });

  it.each([
    ['not in the catalog', 'no-such-provider'],
    ['not configured on this mock-only instance', 'openai'],
  ])(
    'answers 400 pointing at the target whose provider is %s, storing nothing',
    async (_case, provider) => {
      const name = uniqueName();
      const targets = [TWO_TARGETS[0], { provider, model: 'any-model' }];

      const response = await createAlias({ name, targets });
      const listed = await getAliases();

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: {
          message: ANY_MESSAGE,
          type: 'invalid_request_error',
          param: 'targets.1.provider',
          code: null,
        },
      });
      expect(await listed.json()).toEqual({
        object: 'list',
        data: expect.not.arrayContaining([expect.objectContaining({ name })]) as unknown,
      });
    },
  );

  it.each([
    ['targets is empty', { targets: [] }, 'targets'],
    ['a target model is empty', { targets: [{ provider: 'mock', model: '' }] }, 'targets.0.model'],
  ])(
    'answers 400 to a targets replacement pointing at the field when %s',
    async (_case, body, param) => {
      const name = uniqueName();
      await createAlias({ name, targets: TWO_TARGETS });

      const response = await replaceTargets(name, body);

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: { message: ANY_MESSAGE, type: 'invalid_request_error', param, code: null },
      });
    },
  );

  it('keeps the old targets and update date when the middle target names an unusable provider', async () => {
    const name = uniqueName();
    await createBackdatedAlias(name);
    const targets = [
      REPLACEMENT_TARGETS[0],
      { provider: 'openai', model: 'any-model' },
      TWO_TARGETS[1],
    ];

    const response = await replaceTargets(name, { targets });
    const after = await (await getAliases(`/${name}`)).json();

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: {
        message: ANY_MESSAGE,
        type: 'invalid_request_error',
        param: 'targets.1.provider',
        code: null,
      },
    });
    expect(after).toMatchObject({ targets: TWO_TARGETS, updated_at: PAST_TIMESTAMP });
  });

  it('rolls the whole replacement back when a target fails after the alias row was touched', async () => {
    const name = uniqueName();
    await createBackdatedAlias(name);
    const before = await (await getAliases(`/${name}`)).json();
    const targets = [
      { provider: 'mock', model: 'mock-medium' },
      { provider: 'no-such-provider', model: 'any-model' },
      { provider: 'mock', model: 'mock-tiny' },
    ];

    await expect(aliasRepository().replaceTargets(name, targets)).rejects.toThrow(
      UnknownProviderError,
    );
    const after = await (await getAliases(`/${name}`)).json();

    expect(after).toEqual(before);
    expect(after).toMatchObject({ targets: TWO_TARGETS, updated_at: PAST_TIMESTAMP });
  });

  it('deletes an alias with 204, after which it is no longer found', async () => {
    const name = uniqueName();
    await createAlias({ name, targets: TWO_TARGETS });

    const deleted = await deleteAlias(name);
    const fetched = await getAliases(`/${name}`);

    expect(deleted.status).toBe(204);
    expect(await deleted.text()).toBe('');
    expect(fetched.status).toBe(404);
  });

  it.each([
    ['GET /admin/aliases/:name', () => getAliases(`/${uniqueName()}`)],
    [
      'PUT /admin/aliases/:name/targets',
      () => replaceTargets(uniqueName(), { targets: TWO_TARGETS }),
    ],
    ['DELETE /admin/aliases/:name', () => deleteAlias(uniqueName())],
  ])(
    'answers 404 in the OpenAI format to %s for an alias that does not exist',
    async (_route, send) => {
      const response = await send();

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        error: { message: ANY_MESSAGE, type: 'invalid_request_error', param: null, code: null },
      });
    },
  );

  it('validates the replacement body before looking the alias up, answering 400 for an unusable provider on a missing alias', async () => {
    const response = await replaceTargets(uniqueName(), {
      targets: [{ provider: 'openai', model: 'gpt-4o' }],
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: {
        message: ANY_MESSAGE,
        type: 'invalid_request_error',
        param: 'targets.0.provider',
        code: null,
      },
    });
  });

  it('replaces the targets in the order sent and moves only the update date forward', async () => {
    const name = uniqueName();
    await createBackdatedAlias(name);

    const replaced = await replaceTargets(name, { targets: REPLACEMENT_TARGETS });
    const fetched = await getAliases(`/${name}`);

    expect(replaced.status).toBe(200);
    const replacedAlias = (await replaced.json()) as { updated_at: string };
    expect(replacedAlias).toEqual({
      id: ANY_UUID_V7,
      name,
      targets: REPLACEMENT_TARGETS,
      created_at: PAST_TIMESTAMP,
      updated_at: ANY_ISO_8601_UTC,
    });
    expect(Date.parse(replacedAlias.updated_at)).toBeGreaterThan(Date.parse(PAST_TIMESTAMP));
    expect(await fetched.json()).toEqual(replacedAlias);
  });

  it.each([
    [
      'PUT /admin/aliases/:name/targets',
      () => replaceTargets(uniqueName(), { targets: TWO_TARGETS }, NO_CREDENTIAL),
    ],
    ['DELETE /admin/aliases/:name', () => deleteAlias(uniqueName(), NO_CREDENTIAL)],
    [
      'POST /admin/aliases',
      () => createAlias({ name: uniqueName(), targets: TWO_TARGETS }, NO_CREDENTIAL),
    ],
    ['GET /admin/aliases', () => getAliases('', NO_CREDENTIAL)],
    ['GET /admin/aliases/:name', () => getAliases(`/${uniqueName()}`, NO_CREDENTIAL)],
  ])('answers 401 to %s without the admin credential', async (_route, send) => {
    const response = await send();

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
});
