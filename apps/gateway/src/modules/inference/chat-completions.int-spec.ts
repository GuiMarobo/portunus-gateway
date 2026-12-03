import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import OpenAI from 'openai';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.factory';
import { FixedClock } from '../../testing/fixed-clock';
import { MemoryLogDestination } from '../../testing/memory-log-destination';
import { mockProviderBaseUrl } from '../../testing/mock-provider';
import { TEST_ADMIN_API_KEY } from '../../testing/test-environment';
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

const MINIMAL_REQUEST = {
  model: 'gpt-4o-mini',
  messages: [{ role: 'user' as const, content: 'Hello through the gateway' }],
};

describe('POST /v1/chat/completions', () => {
  let infrastructure: TestInfrastructure | undefined;
  let app: NestFastifyApplication | undefined;
  let baseUrl: string;
  let tenantKey: string;

  beforeAll(async () => {
    infrastructure = await startTestInfrastructure();
    const environment = infrastructure.environment({ PROVIDER_BASE_URL: mockProviderBaseUrl() });
    app = await createApp(environment, new MemoryLogDestination(), {
      clock: new FixedClock(NOW),
    });
    await app.listen(EPHEMERAL_PORT, LOOPBACK);
    baseUrl = await app.getUrl();
    tenantKey = await issueTenantKey();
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

  async function issueTenantKey(): Promise<string> {
    const tenant = await adminPost('/admin/tenants', { name: `tenant-${randomUUID()}` });
    return (await adminPost(`/admin/tenants/${tenant.id}/api-keys`, {})).key;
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
});
