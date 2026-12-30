import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { RawEnvironment } from '@portunus/common';
import OpenAI from 'openai';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.factory';
import { FixedClock } from '../../testing/fixed-clock';
import { MemoryLogDestination } from '../../testing/memory-log-destination';
import { mockProviderBaseUrl, waitForMockProviderLogEntry } from '../../testing/mock-provider';
import { TEST_ADMIN_API_KEY } from '../../testing/test-environment';
import {
  startTestInfrastructure,
  type TestInfrastructure,
} from '../../testing/test-infrastructure';

const LOOPBACK = '127.0.0.1';
const EPHEMERAL_PORT = 0;
const NOW = new Date('2026-12-02T10:00:00.000Z');
const ADMIN_HEADERS = {
  authorization: `Bearer ${TEST_ADMIN_API_KEY}`,
  'content-type': 'application/json',
};
const GATEWAY_PROVIDER_HEADER = 'x-gateway-provider';
const GATEWAY_COST_HEADER = 'x-gateway-cost-usd';
const EMBEDDINGS_ALIAS = 'vetores';
const EMBEDDINGS_MODEL = 'mock-embed';
const ONE_MICRO_USD_PER_INPUT_TOKEN = '1';
const TWO_MICRO_USD_PER_OUTPUT_TOKEN = '2';
const MICRO_USD_DIGITS = 6;
const REQUESTED_DIMENSIONS = 8;
const INPUT_MARKER = 'INPUT-MARKER-5b2e';
const INPUTS = [`first ${INPUT_MARKER}`, 'second text', 'third text'];
const INFO_LEVEL = 30;
const ERROR_LEVEL = 50;
const FINISHED_REQUEST_MESSAGES = ['"msg":"request completed"', '"msg":"request errored"'];
const SHORT_PROVIDER_TIMEOUT_MS = '200';
const SLOW_SCENARIO = 'latency=20000';
const SDK_ABORT_AFTER_MS = 500;
const MOCK_CLIENT_CLOSED_MESSAGE = 'client closed the connection before the response finished';

const PROVIDER_ERROR = {
  message: 'The model provider failed to process your request.',
  type: 'api_error',
  param: null,
  code: 'provider_error',
};

const PROVIDER_TIMEOUT = {
  message: 'The model provider did not respond in time. Please retry your request.',
  type: 'api_error',
  param: null,
  code: 'provider_timeout',
};

function belowOneDollarAsText(microUsd: number): string {
  return `0.${String(microUsd).padStart(MICRO_USD_DIGITS, '0')}`;
}

function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (rejection: unknown) => rejection,
  );
}

describe('POST /v1/embeddings', () => {
  let infrastructure: TestInfrastructure | undefined;
  let app: NestFastifyApplication | undefined;
  let baseUrl: string;
  let tenantKey: string;
  const logs = new MemoryLogDestination();

  beforeAll(async () => {
    infrastructure = await startTestInfrastructure();
    app = await createApp(
      infrastructure.environment({ MOCK_PROVIDER_BASE_URL: mockProviderBaseUrl() }),
      logs,
      { clock: new FixedClock(NOW) },
    );
    await app.listen(EPHEMERAL_PORT, LOOPBACK);
    baseUrl = await app.getUrl();
    tenantKey = await issueTenantKey();
    await adminPost('/admin/aliases', {
      name: EMBEDDINGS_ALIAS,
      targets: [{ provider: 'mock', model: EMBEDDINGS_MODEL }],
    });
    await adminPost('/admin/prices', {
      provider: 'mock',
      model: EMBEDDINGS_MODEL,
      input_usd_per_1m: ONE_MICRO_USD_PER_INPUT_TOKEN,
      output_usd_per_1m: TWO_MICRO_USD_PER_OUTPUT_TOKEN,
    });
  });

  afterAll(async () => {
    await app?.close();
    await infrastructure?.stop();
  });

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

  function environmentWith(overrides: RawEnvironment): RawEnvironment {
    if (infrastructure === undefined) {
      throw new Error('test infrastructure did not start');
    }
    return infrastructure.environment(overrides);
  }

  function sdk(url: string = baseUrl): OpenAI {
    return new OpenAI({ baseURL: `${url}/v1`, apiKey: tenantKey, maxRetries: 0 });
  }

  async function withGateway(
    providerBaseUrl: string,
    overrides: RawEnvironment,
    use: (client: OpenAI) => Promise<void>,
  ): Promise<void> {
    const gateway = await createApp(
      environmentWith({ MOCK_PROVIDER_BASE_URL: providerBaseUrl, ...overrides }),
      logs,
    );
    try {
      await gateway.listen(EPHEMERAL_PORT, LOOPBACK);
      await use(sdk(await gateway.getUrl()));
    } finally {
      await gateway.close();
    }
  }

  async function allLinesOf(requestId: string): Promise<string> {
    await logs.waitForLine(
      (line) =>
        line.includes(requestId) &&
        FINISHED_REQUEST_MESSAGES.some((message) => line.includes(message)),
    );
    return logs.lines().join('\n');
  }

  it('answers the SDK default (base64, decoded by the SDK) and float with one vector per input of the requested dimensions, the same vectors, the target model, the provider and the cost at the input price', async () => {
    const request = { model: EMBEDDINGS_ALIAS, input: INPUTS, dimensions: REQUESTED_DIMENSIONS };

    const decoded = await sdk().embeddings.create(request).withResponse();
    const float = await sdk()
      .embeddings.create({ ...request, encoding_format: 'float' })
      .withResponse();

    for (const { data: list, response } of [decoded, float]) {
      expect(list).toMatchObject({ object: 'list', model: EMBEDDINGS_MODEL });
      expect(list.data.map(({ object, index }) => ({ object, index }))).toEqual([
        { object: 'embedding', index: 0 },
        { object: 'embedding', index: 1 },
        { object: 'embedding', index: 2 },
      ]);
      expect(list.data.map(({ embedding }) => embedding.length)).toEqual([
        REQUESTED_DIMENSIONS,
        REQUESTED_DIMENSIONS,
        REQUESTED_DIMENSIONS,
      ]);
      expect(list.usage.prompt_tokens).toBeGreaterThan(0);
      expect(list.usage.total_tokens).toBe(list.usage.prompt_tokens);
      expect(response.headers.get(GATEWAY_PROVIDER_HEADER)).toBe('mock');
      expect(response.headers.get(GATEWAY_COST_HEADER)).toBe(
        belowOneDollarAsText(list.usage.prompt_tokens),
      );
    }
    expect(decoded.data.data.map(({ embedding }) => embedding)).toEqual(
      float.data.data.map(({ embedding }) => embedding),
    );
  });

  it('answers a model that is not an alias with an OpenAI NotFoundError', async () => {
    const error = await rejectionOf(
      sdk().embeddings.create({ model: 'text-embedding-3-small', input: 'hello' }),
    );

    expect(error).toBeInstanceOf(OpenAI.NotFoundError);
    expect(error).toMatchObject({
      status: 404,
      error: {
        message:
          'The model `text-embedding-3-small` does not exist or you do not have access to it.',
        type: 'invalid_request_error',
        param: 'model',
        code: 'model_not_found',
      },
    });
  });

  it('answers an input list with an empty text with an OpenAI BadRequestError pointing at it', async () => {
    const error = await rejectionOf(
      sdk().embeddings.create({ model: EMBEDDINGS_ALIAS, input: ['hello', ''] }),
    );

    expect(error).toBeInstanceOf(OpenAI.BadRequestError);
    expect(error).toMatchObject({
      status: 400,
      error: { type: 'invalid_request_error', param: 'input.1' },
    });
  });

  it('logs one completion line with the operation, the route and the input tokens, but neither the input nor the vectors', async () => {
    const requestId = `embeddings-logged-${randomUUID()}`;

    const list = await sdk().embeddings.create(
      { model: EMBEDDINGS_ALIAS, input: INPUTS, encoding_format: 'base64' },
      { headers: { 'x-request-id': requestId } },
    );

    const vectors: unknown[] = list.data.map(({ embedding }) => embedding);
    const base64Vectors = vectors.filter((vector): vector is string => typeof vector === 'string');
    expect(base64Vectors).toHaveLength(INPUTS.length);
    const completionEntries = logs
      .entries()
      .filter(
        (entry) =>
          entry.level === INFO_LEVEL &&
          entry.request_id === requestId &&
          entry.msg === 'inference completed',
      );
    expect(completionEntries).toEqual([
      expect.objectContaining({
        operation: 'embeddings',
        alias: EMBEDDINGS_ALIAS,
        provider: 'mock',
        model: EMBEDDINGS_MODEL,
        prompt_tokens: list.usage.prompt_tokens,
        completion_tokens: 0,
        cost_micro_usd: list.usage.prompt_tokens,
      }),
    ]);
    const allLines = await allLinesOf(requestId);
    expect(allLines).not.toContain(INPUT_MARKER);
    for (const vector of base64Vectors) {
      expect(allLines).not.toContain(vector);
    }
    expect(
      logs
        .entries()
        .filter((entry) => entry.request_id === requestId)
        .map((entry) => entry.msg),
    ).not.toContain('inference cancelled');
  });

  it.each<[string, () => string, RawEnvironment, number, typeof PROVIDER_ERROR]>([
    ['a provider 500', () => mockProviderBaseUrl('error=500'), {}, 502, PROVIDER_ERROR],
    [
      'a provider slower than the timeout',
      () => mockProviderBaseUrl('error=timeout'),
      { PROVIDER_TIMEOUT_MS: SHORT_PROVIDER_TIMEOUT_MS },
      504,
      PROVIDER_TIMEOUT,
    ],
  ])(
    'answers %s with a generic OpenAI server error and no cost header, keeping the input out of the log',
    async (_case, providerBaseUrl, overrides, status, expectedError) => {
      await withGateway(providerBaseUrl(), overrides, async (client) => {
        const requestId = `embeddings-failure-${randomUUID()}`;

        const error = await rejectionOf(
          client.embeddings.create(
            { model: EMBEDDINGS_ALIAS, input: INPUTS },
            { headers: { 'x-request-id': requestId } },
          ),
        );

        expect(error).toBeInstanceOf(OpenAI.InternalServerError);
        expect(error).toMatchObject({ status, error: expectedError });
        const errorHeaders =
          error instanceof OpenAI.InternalServerError ? error.headers : undefined;
        expect(errorHeaders?.get(GATEWAY_COST_HEADER)).toBeNull();
        expect(
          logs
            .entries()
            .filter((entry) => entry.level === ERROR_LEVEL && entry.request_id === requestId),
        ).toMatchObject([{ code: expectedError.code }]);
        expect(await allLinesOf(requestId)).not.toContain(INPUT_MARKER);
      });
    },
  );

  it('aborts the provider call and logs a cancellation without errors when the SDK aborts an embeddings call', async () => {
    const requestId = `cancelled-${randomUUID()}`;
    await withGateway(mockProviderBaseUrl(SLOW_SCENARIO), {}, async (client) => {
      const error = await rejectionOf(
        client.embeddings.create(
          { model: EMBEDDINGS_ALIAS, input: INPUTS },
          {
            headers: { 'x-request-id': requestId },
            signal: AbortSignal.timeout(SDK_ABORT_AFTER_MS),
          },
        ),
      );

      expect(error).toBeInstanceOf(OpenAI.APIUserAbortError);
      expect(
        await waitForMockProviderLogEntry(
          (line) => line.includes(requestId) && line.includes(MOCK_CLIENT_CLOSED_MESSAGE),
        ),
      ).toMatchObject({ client_request_id: requestId });
      await logs.waitForLine(
        (line) => line.includes(requestId) && line.includes('"msg":"inference cancelled"'),
      );
    });

    const entries = logs.entries().filter((entry) => entry.request_id === requestId);
    expect(entries.filter((entry) => entry.msg === 'inference cancelled')).toEqual([
      expect.objectContaining({
        level: INFO_LEVEL,
        operation: 'embeddings',
        alias: EMBEDDINGS_ALIAS,
        duration_ms: expect.any(Number) as number,
      }),
    ]);
    expect(entries.filter((entry) => Number(entry.level) > INFO_LEVEL)).toEqual([]);
    expect(logs.lines().join('\n')).not.toContain(INPUT_MARKER);
  });

  describe('with a provider that answers fewer vectors than inputs', () => {
    let provider: Server | undefined;

    afterAll(async () => {
      provider?.closeAllConnections();
      await new Promise<void>((resolve) => {
        if (provider === undefined) {
          resolve();
          return;
        }
        provider.close(() => {
          resolve();
        });
      });
    });

    async function startProviderAnsweringOneVector(): Promise<string> {
      const server = createServer((request, response) => {
        request.resume();
        request.on('end', () => {
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(
            JSON.stringify({
              object: 'list',
              data: [{ object: 'embedding', index: 0, embedding: [0.25, 0.5] }],
              model: EMBEDDINGS_MODEL,
              usage: { prompt_tokens: 4, total_tokens: 4 },
            }),
          );
        });
      });
      provider = server;
      await new Promise<void>((resolve) => server.listen(EPHEMERAL_PORT, LOOPBACK, resolve));
      const { port } = server.address() as AddressInfo;
      return `http://${LOOPBACK}:${String(port)}/v1`;
    }

    it('answers 502 provider_error', async () => {
      await withGateway(await startProviderAnsweringOneVector(), {}, async (client) => {
        const error = await rejectionOf(
          client.embeddings.create({ model: EMBEDDINGS_ALIAS, input: ['first', 'second'] }),
        );

        expect(error).toBeInstanceOf(OpenAI.InternalServerError);
        expect(error).toMatchObject({ status: 502, error: PROVIDER_ERROR });
      });
    });
  });
});
