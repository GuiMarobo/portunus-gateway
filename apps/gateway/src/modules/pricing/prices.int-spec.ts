import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { startTestDatabase, type TestDatabase } from '@portunus/database/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.factory';
import { FixedClock } from '../../testing/fixed-clock';
import { MemoryLogDestination } from '../../testing/memory-log-destination';
import { TEST_ADMIN_API_KEY, testEnvironment } from '../../testing/test-environment';

const LOOPBACK = '127.0.0.1';
const EPHEMERAL_PORT = 0;
const NOW = new Date('2026-12-10T12:00:00.000Z');
const NEXT_WEEK = '2026-12-17T12:00:00.000Z';
const NEXT_MONTH = '2027-01-10T12:00:00.000Z';
const LARGEST_STORABLE_PRICE = '9223372036854.775807';
const ONE_MICRO_USD_ABOVE_LARGEST_STORABLE_PRICE = '9223372036854.775808';
const ONE_MS_BEFORE_NOW = '2026-12-10T11:59:59.999Z';
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ISO_8601_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const ANY_UUID_V7: unknown = expect.stringMatching(UUID_V7);
const ANY_ISO_8601_UTC: unknown = expect.stringMatching(ISO_8601_UTC);
const ANY_MESSAGE: unknown = expect.any(String);
const ADMIN_CREDENTIAL = { authorization: `Bearer ${TEST_ADMIN_API_KEY}` };
const NO_CREDENTIAL = {};

describe('/admin/prices', () => {
  let database: TestDatabase | undefined;
  let app: NestFastifyApplication | undefined;
  let baseUrl: string;

  beforeAll(async () => {
    database = await startTestDatabase();
    app = await createApp(
      testEnvironment({ DATABASE_URL: database.url, LOG_LEVEL: 'silent' }),
      new MemoryLogDestination(),
      { clock: new FixedClock(NOW) },
    );
    await app.listen(EPHEMERAL_PORT, LOOPBACK);
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app?.close();
    await database?.stop();
  });

  function registerPrice(
    body: unknown,
    credentialHeaders: Record<string, string> = ADMIN_CREDENTIAL,
  ): Promise<Response> {
    return fetch(`${baseUrl}/admin/prices`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...credentialHeaders },
      body: JSON.stringify(body),
    });
  }

  function listPrices(
    query: Record<string, string>,
    credentialHeaders: Record<string, string> = ADMIN_CREDENTIAL,
  ): Promise<Response> {
    return fetch(`${baseUrl}/admin/prices?${new URLSearchParams(query).toString()}`, {
      headers: credentialHeaders,
    });
  }

  function uniqueModel(): string {
    return `model-${randomUUID()}`;
  }

  function validPrice(model: string): Record<string, unknown> {
    return { provider: 'mock', model, input_usd_per_1m: '0.15', output_usd_per_1m: '0.6' };
  }

  it.each([
    ['without valid_from starts at the injected now', {}, NOW.toISOString()],
    ['starting exactly now', { valid_from: NOW.toISOString() }, NOW.toISOString()],
    ['scheduled for next week', { valid_from: NEXT_WEEK }, NEXT_WEEK],
    ['with a non-UTC offset', { valid_from: '2026-12-17T09:00:00-03:00' }, NEXT_WEEK],
  ])('registers a price %s, with prices as 6-decimal text', async (_case, start, validFrom) => {
    const model = uniqueModel();

    const response = await registerPrice({
      provider: 'mock',
      model,
      input_usd_per_1m: '0.15',
      output_usd_per_1m: '12',
      ...start,
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      id: ANY_UUID_V7,
      provider: 'mock',
      model,
      input_usd_per_1m: '0.150000',
      output_usd_per_1m: '12.000000',
      valid_from: validFrom,
      valid_until: null,
      created_at: ANY_ISO_8601_UTC,
    });
  });

  it('answers a price registered before a later one with valid_until where the later one starts', async () => {
    const model = uniqueModel();

    const later = await registerPrice({ ...validPrice(model), valid_from: NEXT_MONTH });
    const earlier = await registerPrice({ ...validPrice(model), valid_from: NEXT_WEEK });

    expect(await later.json()).toMatchObject({ valid_from: NEXT_MONTH, valid_until: null });
    expect(earlier.status).toBe(201);
    expect(await earlier.json()).toMatchObject({ valid_from: NEXT_WEEK, valid_until: NEXT_MONTH });
  });

  it('registers the largest price a bigint stores, reading it back exactly', async () => {
    const response = await registerPrice({
      ...validPrice(uniqueModel()),
      output_usd_per_1m: LARGEST_STORABLE_PRICE,
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ output_usd_per_1m: LARGEST_STORABLE_PRICE });
  });

  it.each([
    ['a price is a JSON number', { input_usd_per_1m: 0.15 }, 'input_usd_per_1m'],
    ['a price is in scientific notation', { output_usd_per_1m: '1e-3' }, 'output_usd_per_1m'],
    [
      'a price is one micro-dollar above what a bigint stores',
      { input_usd_per_1m: ONE_MICRO_USD_ABOVE_LARGEST_STORABLE_PRICE },
      'input_usd_per_1m',
    ],
    ['valid_from is one millisecond before now', { valid_from: ONE_MS_BEFORE_NOW }, 'valid_from'],
    ['the provider is not in the catalog', { provider: 'acme' }, 'provider'],
  ])('answers 400 pointing at the field when %s', async (_case, override, param) => {
    const response = await registerPrice({ ...validPrice(uniqueModel()), ...override });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: { message: ANY_MESSAGE, type: 'invalid_request_error', param, code: null },
    });
  });

  it('answers 409 when the same model already has a price starting at the same instant', async () => {
    const model = uniqueModel();
    await registerPrice({ ...validPrice(model), valid_from: NEXT_WEEK });

    const response = await registerPrice({
      ...validPrice(model),
      input_usd_per_1m: '0.2',
      valid_from: NEXT_WEEK,
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: { message: ANY_MESSAGE, type: 'invalid_request_error', param: null, code: 'conflict' },
    });
  });

  it('lists the history of one model in start order, each ending where the next starts', async () => {
    const model = uniqueModel();
    await registerPrice({ ...validPrice(model), input_usd_per_1m: '3', valid_from: NEXT_MONTH });
    await registerPrice({ ...validPrice(model), input_usd_per_1m: '1' });
    await registerPrice({ ...validPrice(model), input_usd_per_1m: '2', valid_from: NEXT_WEEK });
    await registerPrice(validPrice(uniqueModel()));

    const response = await listPrices({ provider: 'mock', model });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      object: 'list',
      data: [
        { input: '1.000000', valid_from: NOW.toISOString(), valid_until: NEXT_WEEK },
        { input: '2.000000', valid_from: NEXT_WEEK, valid_until: NEXT_MONTH },
        { input: '3.000000', valid_from: NEXT_MONTH, valid_until: null },
      ].map(({ input, ...period }) => ({
        id: ANY_UUID_V7,
        provider: 'mock',
        model,
        input_usd_per_1m: input,
        output_usd_per_1m: '0.600000',
        created_at: ANY_ISO_8601_UTC,
        ...period,
      })),
    });
  });

  it('finds a price by the same padded model name it was registered with', async () => {
    const paddedModel = ` ${uniqueModel()} `;
    await registerPrice(validPrice(paddedModel));

    const response = await listPrices({ provider: 'mock', model: paddedModel });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: [{ model: paddedModel.trim(), valid_from: NOW.toISOString() }],
    });
  });

  it('lists an empty history for a model without prices', async () => {
    const response = await listPrices({ provider: 'mock', model: uniqueModel() });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ object: 'list', data: [] });
  });

  it.each([
    ['registering', () => registerPrice(validPrice(uniqueModel()), NO_CREDENTIAL)],
    ['listing', () => listPrices({ provider: 'mock', model: 'mock-small' }, NO_CREDENTIAL)],
  ])('answers 401 to %s without the admin key', async (_case, request) => {
    const response = await request();

    expect(response.status).toBe(401);
  });

  it.each(['PUT', 'PATCH', 'DELETE'])('offers no %s route to rewrite a price', async (method) => {
    const model = uniqueModel();
    const created = await registerPrice(validPrice(model));
    const { id } = (await created.json()) as { id: string };

    const response = await fetch(`${baseUrl}/admin/prices/${id}`, {
      method,
      headers: { 'content-type': 'application/json', ...ADMIN_CREDENTIAL },
      body: JSON.stringify(validPrice(model)),
    });

    expect(response.status).toBe(404);
  });

  it.each([
    ['provider', { model: 'mock-small' }],
    ['model', { provider: 'mock' }],
  ])('answers 400 pointing at %s when it is missing from the query', async (param, query) => {
    const response = await listPrices(query);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: { message: ANY_MESSAGE, type: 'invalid_request_error', param, code: null },
    });
  });
});
