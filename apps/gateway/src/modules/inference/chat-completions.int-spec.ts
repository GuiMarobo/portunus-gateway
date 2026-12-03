import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { RawEnvironment } from '@portunus/common';
import OpenAI from 'openai';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.factory';
import { FixedClock } from '../../testing/fixed-clock';
import { MemoryLogDestination } from '../../testing/memory-log-destination';
import { mockProviderBaseUrl } from '../../testing/mock-provider';
import { TEST_ADMIN_API_KEY, UNREACHABLE_PROVIDER_BASE_URL } from '../../testing/test-environment';
import {
  startTestInfrastructure,
  type TestInfrastructure,
} from '../../testing/test-infrastructure';

const LOOPBACK = '127.0.0.1';
const EPHEMERAL_PORT = 0;
const NOW = new Date('2026-12-02T10:00:00.000Z');
const NOW_UNIX_SECONDS = 1796205600;
const MOCK_DEFAULT_COMPLETION_TOKENS = 16;
const COMPLETION_ID = /^chatcmpl-[0-9A-Za-z]{24}$/;
const ADMIN_HEADERS = {
  authorization: `Bearer ${TEST_ADMIN_API_KEY}`,
  'content-type': 'application/json',
};

const INVALID_REQUEST_ERROR = 'invalid_request_error';
const ERROR_LEVEL = 50;
const SHORT_PROVIDER_TIMEOUT_MS = '200';
const PROMPT_MARKER = 'PROMPT-MARKER-07c1';
const LOW_BODY_LIMIT_BYTES = 2048;
const MOCK_LATENCY_MS = 1000;
const TWO_BYTE_CHARACTER = 'é';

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

const MINIMAL_REQUEST = {
  model: 'gpt-4o-mini',
  messages: [{ role: 'user' as const, content: 'Hello through the gateway' }],
};

const BODY_TOO_LARGE = {
  error: {
    message: 'Your request body is too large.',
    type: INVALID_REQUEST_ERROR,
    param: null,
    code: null,
  },
};

function chatBody(content: string): string {
  return JSON.stringify({ ...MINIMAL_REQUEST, messages: [{ role: 'user', content }] });
}

function asciiChatBodyOfBytes(bytes: number): string {
  return chatBody('a'.repeat(bytes - Buffer.byteLength(chatBody(''))));
}

function chunkedStreamOf(body: string): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(body));
      controller.close();
    },
  });
}

describe('POST /v1/chat/completions', () => {
  let infrastructure: TestInfrastructure | undefined;
  let app: NestFastifyApplication | undefined;
  let baseUrl: string;
  let tenantKey: string;
  let tenantId: string;
  const logs = new MemoryLogDestination();

  beforeAll(async () => {
    infrastructure = await startTestInfrastructure();
    const environment = infrastructure.environment({ PROVIDER_BASE_URL: mockProviderBaseUrl() });
    app = await createApp(environment, logs, {
      clock: new FixedClock(NOW),
    });
    await app.listen(EPHEMERAL_PORT, LOOPBACK);
    baseUrl = await app.getUrl();
    ({ tenantId, key: tenantKey } = await issueTenantKey());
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
    return (await response.json()) as { id: string; key: string };
  }

  async function issueTenantKey(): Promise<{ tenantId: string; key: string }> {
    const tenant = await adminPost('/admin/tenants', { name: `tenant-${randomUUID()}` });
    const { key } = await adminPost(`/admin/tenants/${tenant.id}/api-keys`, {});
    return { tenantId: tenant.id, key };
  }

  function environmentWith(overrides: RawEnvironment): RawEnvironment {
    if (infrastructure === undefined) {
      throw new Error('test infrastructure did not start');
    }
    return infrastructure.environment(overrides);
  }

  function sdk(apiKey: string = tenantKey): OpenAI {
    return new OpenAI({ baseURL: `${baseUrl}/v1`, apiKey, maxRetries: 0 });
  }

  it('answers the official SDK with an OpenAI chat completion and the request id', async () => {
    const requestId = `chat-${randomUUID()}`;

    const { data: completion, response } = await sdk()
      .chat.completions.create(MINIMAL_REQUEST, { headers: { 'x-request-id': requestId } })
      .withResponse();

    expect(response.status).toBe(200);
    expect(response.headers.get('x-request-id')).toBe(requestId);
    expect(completion).toMatchObject({
      object: 'chat.completion',
      created: NOW_UNIX_SECONDS,
      model: 'gpt-4o-mini',
      choices: [{ index: 0, message: { role: 'assistant' }, finish_reason: 'stop' }],
      usage: { completion_tokens: MOCK_DEFAULT_COMPLETION_TOKENS },
    });
    expect(completion.id).toMatch(COMPLETION_ID);
    expect(completion.choices[0]?.message.content).toMatch(/\S/);
    const usage = completion.usage;
    expect(usage?.prompt_tokens).toBeGreaterThan(0);
    expect(usage?.total_tokens).toBe((usage?.prompt_tokens ?? 0) + MOCK_DEFAULT_COMPLETION_TOKENS);
  });

  it.each<[string, object, object]>([
    [
      'a message content of the wrong type',
      { ...MINIMAL_REQUEST, messages: [{ role: 'user', content: 42 }] },
      {
        message: 'Invalid input: expected string, received number',
        param: 'messages.0.content',
        code: null,
      },
    ],
    [
      'an unknown field',
      { ...MINIMAL_REQUEST, logprobs: true },
      {
        message: 'Unrecognized request argument supplied: logprobs',
        param: 'logprobs',
        code: 'unknown_parameter',
      },
    ],
    [
      'stream: true',
      { ...MINIMAL_REQUEST, stream: true },
      {
        message: 'Streaming is not supported yet. Set stream to false.',
        param: 'stream',
        code: 'unsupported_parameter',
      },
    ],
  ])('rejects %s with an OpenAI BadRequestError', async (_case, body, expectedError) => {
    const error = await sdk()
      .post('/chat/completions', { body })
      .then(
        () => undefined,
        (rejection: unknown) => rejection,
      );

    expect(error).toBeInstanceOf(OpenAI.BadRequestError);
    expect(error).toMatchObject({
      status: 400,
      error: { type: INVALID_REQUEST_ERROR, ...expectedError },
    });
  });

  it('rejects a text/plain body, which reaches the schema as a string', async () => {
    const response = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tenantKey}`, 'content-type': 'text/plain' },
      body: JSON.stringify(MINIMAL_REQUEST),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: {
        message: 'Invalid input: expected object, received string',
        type: INVALID_REQUEST_ERROR,
        param: null,
        code: null,
      },
    });
  });

  it.each([
    [
      'malformed JSON',
      'application/json',
      '{"model": ',
      400,
      'We could not read the body of your request. Send it as valid JSON.',
    ],
    [
      'an application/xml body',
      'application/xml',
      '<model>gpt-4o-mini</model>',
      415,
      'Unsupported content-type. Send the body as JSON with content-type application/json.',
    ],
  ])('rejects %s in the OpenAI format', async (_case, contentType, body, status, message) => {
    const response = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tenantKey}`, 'content-type': contentType },
      body,
    });

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({
      error: { message, type: INVALID_REQUEST_ERROR, param: null, code: null },
    });
  });

  it('authenticates before validating: an invalid body without a key gets 401, not 400', async () => {
    const anonymous = new OpenAI({
      baseURL: `${baseUrl}/v1`,
      apiKey: 'unused',
      defaultHeaders: { authorization: null },
      maxRetries: 0,
    });

    const error = await anonymous.post('/chat/completions', { body: { logprobs: true } }).then(
      () => undefined,
      (rejection: unknown) => rejection,
    );

    expect(error).toBeInstanceOf(OpenAI.AuthenticationError);
    expect(error).toMatchObject({
      status: 401,
      error: { type: INVALID_REQUEST_ERROR, code: 'invalid_api_key' },
    });
  });

  describe('with a low body limit', () => {
    let limitedApp: NestFastifyApplication | undefined;
    let limitedUrl: string;

    beforeAll(async () => {
      limitedApp = await createApp(
        environmentWith({
          CHAT_BODY_LIMIT_BYTES: String(LOW_BODY_LIMIT_BYTES),
          PROVIDER_BASE_URL: mockProviderBaseUrl(`latency=${String(MOCK_LATENCY_MS)}`),
        }),
        logs,
      );
      await limitedApp.listen(EPHEMERAL_PORT, LOOPBACK);
      limitedUrl = `${await limitedApp.getUrl()}/v1/chat/completions`;
    });

    afterAll(async () => {
      await limitedApp?.close();
    });

    async function timedChatPost(
      body: string | ReadableStream<Uint8Array>,
      authorization: Record<string, string> = { authorization: `Bearer ${tenantKey}` },
    ): Promise<{ status: number; body: unknown; elapsedMs: number }> {
      const startedAt = performance.now();
      const response = await fetch(limitedUrl, {
        method: 'POST',
        headers: { ...authorization, 'content-type': 'application/json' },
        body,
        duplex: 'half',
      });
      const parsed: unknown = await response.json();
      return { status: response.status, body: parsed, elapsedMs: performance.now() - startedAt };
    }

    it('forwards a body of exactly the limit to the provider', async () => {
      const result = await timedChatPost(asciiChatBodyOfBytes(LOW_BODY_LIMIT_BYTES));

      expect(result.status).toBe(200);
      expect(result.body).toMatchObject({ object: 'chat.completion' });
      expect(result.elapsedMs).toBeGreaterThanOrEqual(MOCK_LATENCY_MS);
    });

    it.each<[string, () => string | ReadableStream<Uint8Array>]>([
      ['one byte above the limit', () => asciiChatBodyOfBytes(LOW_BODY_LIMIT_BYTES + 1)],
      [
        'under the limit in characters but above it in UTF-8 bytes',
        () => chatBody(TWO_BYTE_CHARACTER.repeat(LOW_BODY_LIMIT_BYTES / 2)),
      ],
      [
        'above the limit and chunked, without content-length',
        () => chunkedStreamOf(asciiChatBodyOfBytes(LOW_BODY_LIMIT_BYTES + 1)),
      ],
    ])('rejects a body %s with 413 before calling the provider', async (_case, body) => {
      const result = await timedChatPost(body());

      expect(result.status).toBe(413);
      expect(result.body).toEqual(BODY_TOO_LARGE);
      expect(result.elapsedMs).toBeLessThan(MOCK_LATENCY_MS);
    });

    it('reads the body before authenticating: an oversized body without a key gets 413, not 401', async () => {
      const result = await timedChatPost(asciiChatBodyOfBytes(LOW_BODY_LIMIT_BYTES + 1), {});

      expect(result.status).toBe(413);
      expect(result.body).toEqual(BODY_TOO_LARGE);
    });
  });

  it.each<[string, () => string, Record<string, string>, number, typeof PROVIDER_ERROR]>([
    ['a provider 500', () => mockProviderBaseUrl('error=500'), {}, 502, PROVIDER_ERROR],
    ['a provider 503', () => mockProviderBaseUrl('error=503'), {}, 502, PROVIDER_ERROR],
    [
      'a provider 429, which the client did not cause',
      () => mockProviderBaseUrl('error=429'),
      {},
      502,
      PROVIDER_ERROR,
    ],
    ['a provider nobody listens on', () => UNREACHABLE_PROVIDER_BASE_URL, {}, 502, PROVIDER_ERROR],
    [
      'a provider slower than the timeout',
      () => mockProviderBaseUrl('error=timeout'),
      { PROVIDER_TIMEOUT_MS: SHORT_PROVIDER_TIMEOUT_MS },
      504,
      PROVIDER_TIMEOUT,
    ],
  ])(
    'answers %s with a generic OpenAI server error and logs it without the prompt',
    async (_case, providerBaseUrl, overrides, status, expectedError) => {
      const failingApp = await createApp(
        environmentWith({ PROVIDER_BASE_URL: providerBaseUrl(), ...overrides }),
        logs,
      );
      try {
        await failingApp.listen(EPHEMERAL_PORT, LOOPBACK);
        const client = new OpenAI({
          baseURL: `${await failingApp.getUrl()}/v1`,
          apiKey: tenantKey,
          maxRetries: 0,
        });
        const requestId = `failure-${randomUUID()}`;

        const error = await client.chat.completions
          .create(
            { ...MINIMAL_REQUEST, messages: [{ role: 'user', content: PROMPT_MARKER }] },
            { headers: { 'x-request-id': requestId } },
          )
          .then(
            () => undefined,
            (rejection: unknown) => rejection,
          );

        expect(error).toBeInstanceOf(OpenAI.InternalServerError);
        expect(error).toMatchObject({ status, error: expectedError });
        const errorEntries = logs
          .entries()
          .filter((entry) => entry.level === ERROR_LEVEL && entry.request_id === requestId);
        expect(errorEntries).toMatchObject([
          { request_id: requestId, tenant_id: tenantId, code: expectedError.code },
        ]);
        expect(logs.lines().join('\n')).not.toContain(PROMPT_MARKER);
      } finally {
        await failingApp.close();
      }
    },
  );
});
