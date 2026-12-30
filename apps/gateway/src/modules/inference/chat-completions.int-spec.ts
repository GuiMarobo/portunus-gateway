import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { RawEnvironment } from '@portunus/common';
import OpenAI from 'openai';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app.factory';
import { FixedClock } from '../../testing/fixed-clock';
import { MemoryLogDestination } from '../../testing/memory-log-destination';
import { mockProviderBaseUrl, waitForMockProviderLogEntry } from '../../testing/mock-provider';
import { SettableClock } from '../../testing/settable-clock';
import { TEST_ADMIN_API_KEY, UNREACHABLE_PROVIDER_BASE_URL } from '../../testing/test-environment';
import {
  startTestInfrastructure,
  type TestInfrastructure,
} from '../../testing/test-infrastructure';
import { calculateCost } from '../pricing/domain/cost';
import { findEffectivePrice } from '../pricing/domain/effective-price';
import { PRICE_CATALOG, type PriceCatalog } from '../pricing/domain/price-catalog';
import { StreamChatUseCase } from './application/stream-chat.use-case';
import type { LlmProvider } from '../providers/domain/llm-provider';
import { PROVIDER_REGISTRY, type ProviderRegistry } from '../providers/domain/provider-registry';

const LOOPBACK = '127.0.0.1';
const EPHEMERAL_PORT = 0;
const NOW = new Date('2026-12-02T10:00:00.000Z');
const NOW_UNIX_SECONDS = 1796205600;
const MOCK_DEFAULT_COMPLETION_TOKENS = 16;
const COMPLETION_TOKEN_LIMIT = 5;
const COMPLETION_ID = /^chatcmpl-[0-9A-Za-z]{24}$/;
const ADMIN_HEADERS = {
  authorization: `Bearer ${TEST_ADMIN_API_KEY}`,
  'content-type': 'application/json',
};

const INVALID_REQUEST_ERROR = 'invalid_request_error';
const INFO_LEVEL = 30;
const WARN_LEVEL = 40;
const ERROR_LEVEL = 50;
const MOCK_REQUEST_ID = /^req_/;
const FINISHED_REQUEST_MESSAGES = [
  '"msg":"inference completed"',
  '"msg":"inference stream failed"',
  '"msg":"inference cancelled"',
  '"msg":"request completed"',
  '"msg":"request errored"',
];
const SHORT_PROVIDER_TIMEOUT_MS = '200';
const SLOW_SCENARIO = 'latency=20000';
const SLOW_FIRST_CHUNK_SCENARIO = 'ttfb=20000';
const SLOW_CHUNKS_SCENARIO = 'chunk-delay=5000';
const STEADY_CHUNKS_SCENARIO = 'chunk-delay=100';
const SHORT_STREAM_IDLE_TIMEOUT_MS = '600';
const SDK_ABORT_AFTER_MS = 500;
const SDK_ABORT_AFTER_DELTAS = 2;
const USAGE_OMITTED_SCENARIO = 'usage=omit';
const STREAM_CUT_AFTER_CHUNKS = 3;
const STREAM_CUT_SCENARIO = `error=stream-cut;cut-after=${String(STREAM_CUT_AFTER_CHUNKS)}`;
const MOCK_CLIENT_CLOSED_MESSAGE = 'client closed the connection before the response finished';
const PROMPT_MARKER = 'PROMPT-MARKER-07c1';
const LOW_BODY_LIMIT_BYTES = 2048;
const MOCK_LATENCY_MS = 1000;
const TWO_BYTE_CHARACTER = 'é';
const GATEWAY_PROVIDER_HEADER = 'x-gateway-provider';
const GATEWAY_COST_HEADER = 'x-gateway-cost-usd';
const UNCONFIGURED_PROVIDER_ALIAS = 'openai-only';
const NOT_AN_ALIAS = 'gpt-4o';
const PRICED_ALIAS = 'rapido';
const ALIAS_TARGET_MODELS: [alias: string, model: string][] = [
  ['rapido', 'mock-small'],
  ['inteligente', 'mock-large'],
];
const ONE_HOUR_LATER = new Date('2026-12-02T11:00:00.000Z');
const MICRO_USD_DIGITS = 6;

interface PricePerToken {
  readonly inputMicroUsd: number;
  readonly outputMicroUsd: number;
}

const ONE_AND_TWO_DOLLARS_PER_MILLION: PricePerToken = { inputMicroUsd: 1, outputMicroUsd: 2 };
const THREE_AND_FIVE_DOLLARS_PER_MILLION: PricePerToken = { inputMicroUsd: 3, outputMicroUsd: 5 };
const ALIAS_PRICES: [alias: string, model: string, price: PricePerToken][] = [
  ['rapido', 'mock-small', ONE_AND_TWO_DOLLARS_PER_MILLION],
  ['inteligente', 'mock-large', THREE_AND_FIVE_DOLLARS_PER_MILLION],
];

function microUsdByHand(usage: OpenAI.CompletionUsage | undefined, price: PricePerToken): number {
  if (usage === undefined) {
    throw new Error('the completion carries no usage');
  }
  return usage.prompt_tokens * price.inputMicroUsd + usage.completion_tokens * price.outputMicroUsd;
}

function belowOneDollarAsText(microUsd: number): string {
  return `0.${String(microUsd).padStart(MICRO_USD_DIGITS, '0')}`;
}

const PROVIDER_ERROR = {
  message: 'The model provider failed to process your request.',
  type: 'api_error',
  param: null,
  code: 'provider_error',
};

const MODEL_NOT_FOUND = {
  message: 'The model `gpt-4o` does not exist or you do not have access to it.',
  type: INVALID_REQUEST_ERROR,
  param: 'model',
  code: 'model_not_found',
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

const MARKED_REQUEST = {
  ...MINIMAL_REQUEST,
  messages: [{ role: 'user' as const, content: PROMPT_MARKER }],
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
    const environment = infrastructure.environment({
      MOCK_PROVIDER_BASE_URL: mockProviderBaseUrl(),
    });
    app = await createApp(environment, logs, {
      clock: new FixedClock(NOW),
    });
    await app.listen(EPHEMERAL_PORT, LOOPBACK);
    baseUrl = await app.getUrl();
    ({ tenantId, key: tenantKey } = await issueTenantKey());
    await createMockAlias(MINIMAL_REQUEST.model, MINIMAL_REQUEST.model);
    for (const [alias, model] of ALIAS_TARGET_MODELS) {
      await createMockAlias(alias, model);
    }
    for (const [, model, price] of ALIAS_PRICES) {
      await registerPrice(baseUrl, model, price);
    }
    await insertAliasTargetingUnconfiguredOpenAi();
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

  async function createMockAlias(name: string, model: string): Promise<void> {
    const response = await fetch(`${baseUrl}/admin/aliases`, {
      method: 'POST',
      headers: ADMIN_HEADERS,
      body: JSON.stringify({ name, targets: [{ provider: 'mock', model }] }),
    });
    if (!response.ok) {
      throw new Error(`could not create alias ${name}: ${String(response.status)}`);
    }
  }

  async function registerPrice(
    gatewayUrl: string,
    model: string,
    { inputMicroUsd, outputMicroUsd }: PricePerToken,
  ): Promise<void> {
    const response = await fetch(`${gatewayUrl}/admin/prices`, {
      method: 'POST',
      headers: ADMIN_HEADERS,
      body: JSON.stringify({
        provider: 'mock',
        model,
        input_usd_per_1m: String(inputMicroUsd),
        output_usd_per_1m: String(outputMicroUsd),
      }),
    });
    if (!response.ok) {
      throw new Error(`could not price ${model}: ${String(response.status)}`);
    }
  }

  async function insertAliasTargetingUnconfiguredOpenAi(): Promise<void> {
    await infrastructure?.database.query(
      `WITH alias AS (INSERT INTO model_aliases (name) VALUES ($1) RETURNING id)
       INSERT INTO alias_targets (alias_id, position, provider_id, model)
       SELECT alias.id, 0, providers.id, $2 FROM alias, providers WHERE providers.slug = 'openai'`,
      [UNCONFIGURED_PROVIDER_ALIAS, 'gpt-4o-mini'],
    );
  }

  function mockProvider(): LlmProvider {
    const provider = app?.get<ProviderRegistry>(PROVIDER_REGISTRY, { strict: false }).get('mock');
    if (provider === undefined) {
      throw new Error('gateway app did not start');
    }
    return provider;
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

  async function withGateway(
    providerBaseUrl: string,
    use: (client: OpenAI, gateway: NestFastifyApplication) => Promise<void>,
    overrides: RawEnvironment = {},
  ): Promise<void> {
    const gateway = await createApp(
      environmentWith({ MOCK_PROVIDER_BASE_URL: providerBaseUrl, ...overrides }),
      logs,
    );
    try {
      await gateway.listen(EPHEMERAL_PORT, LOOPBACK);
      await use(
        new OpenAI({
          baseURL: `${await gateway.getUrl()}/v1`,
          apiKey: tenantKey,
          maxRetries: 0,
        }),
        gateway,
      );
    } finally {
      await gateway.close();
    }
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

  it.each(ALIAS_TARGET_MODELS)(
    'serves the alias %s with its target model %s and names the provider that answered',
    async (alias, targetModel) => {
      const { data: completion, response } = await sdk()
        .chat.completions.create({ ...MINIMAL_REQUEST, model: alias })
        .withResponse();

      expect(completion.model).toBe(targetModel);
      expect(response.headers.get(GATEWAY_PROVIDER_HEADER)).toBe('mock');
    },
  );

  it.each(ALIAS_PRICES)(
    'charges the alias %s (%s) at its own price: the cost header is its usage priced by hand',
    async (alias, _model, price) => {
      const { data: completion, response } = await sdk()
        .chat.completions.create({ ...MINIMAL_REQUEST, model: alias })
        .withResponse();

      expect(response.headers.get(GATEWAY_COST_HEADER)).toBe(
        belowOneDollarAsText(microUsdByHand(completion.usage, price)),
      );
    },
  );

  it('prices the calls after a new price starts with it, while the earlier call instant keeps its cost', async () => {
    const clock = new SettableClock(NOW);
    const pricedApp = await createApp(
      environmentWith({ MOCK_PROVIDER_BASE_URL: mockProviderBaseUrl() }),
      logs,
      { clock },
    );
    try {
      await pricedApp.listen(EPHEMERAL_PORT, LOOPBACK);
      const pricedUrl = await pricedApp.getUrl();
      const client = new OpenAI({ baseURL: `${pricedUrl}/v1`, apiKey: tenantKey, maxRetries: 0 });
      const model = `mock-${randomUUID()}`;
      await createMockAlias(model, model);
      await registerPrice(pricedUrl, model, ONE_AND_TWO_DOLLARS_PER_MILLION);

      const before = await client.chat.completions
        .create({ ...MINIMAL_REQUEST, model })
        .withResponse();
      clock.set(ONE_HOUR_LATER);
      await registerPrice(pricedUrl, model, THREE_AND_FIVE_DOLLARS_PER_MILLION);
      const after = await client.chat.completions
        .create({ ...MINIMAL_REQUEST, model })
        .withResponse();

      const costBefore = belowOneDollarAsText(
        microUsdByHand(before.data.usage, ONE_AND_TWO_DOLLARS_PER_MILLION),
      );
      expect(before.response.headers.get(GATEWAY_COST_HEADER)).toBe(costBefore);
      expect(after.response.headers.get(GATEWAY_COST_HEADER)).toBe(
        belowOneDollarAsText(microUsdByHand(after.data.usage, THREE_AND_FIVE_DOLLARS_PER_MILLION)),
      );
      const history = await pricedApp
        .get<PriceCatalog>(PRICE_CATALOG, { strict: false })
        .historyOf('mock', model);
      const priceAtTheEarlierCall = findEffectivePrice(history, NOW);
      if (priceAtTheEarlierCall === undefined || before.data.usage === undefined) {
        throw new Error('the earlier call has no price or no usage');
      }
      const recalculated = calculateCost(
        {
          inputTokens: before.data.usage.prompt_tokens,
          outputTokens: before.data.usage.completion_tokens,
        },
        priceAtTheEarlierCall,
      );
      expect(history).toHaveLength(2);
      expect(recalculated.toDollars()).toBe(costBefore);
    } finally {
      await pricedApp.close();
    }
  });

  it('answers an alias without a price with 200 and no cost header, warning with the provider and model', async () => {
    const requestId = `unpriced-${randomUUID()}`;

    const { data: completion, response } = await sdk()
      .chat.completions.create(MARKED_REQUEST, { headers: { 'x-request-id': requestId } })
      .withResponse();

    expect(response.status).toBe(200);
    expect(response.headers.get(GATEWAY_COST_HEADER)).toBeNull();
    expect(entriesOf(requestId, WARN_LEVEL)).toMatchObject([
      { msg: 'model price missing', provider: 'mock', model: MARKED_REQUEST.model },
    ]);
    expect(
      entriesOf(requestId, INFO_LEVEL).find((entry) => entry.msg === 'inference completed'),
    ).toMatchObject({ cost_micro_usd: null });
    const allLines = await allLinesOf(requestId);
    expect(allLines).not.toContain(PROMPT_MARKER);
    expect(allLines).not.toContain(completion.choices[0]?.message.content);
  });

  it('serves the next call with the new target model right after the alias targets are replaced, even with the alias cached', async () => {
    const alias = `alias-${randomUUID()}`;
    await createMockAlias(alias, 'mock-small');
    const beforeReplacing = await sdk().chat.completions.create({
      ...MINIMAL_REQUEST,
      model: alias,
    });

    const replaced = await fetch(`${baseUrl}/admin/aliases/${alias}/targets`, {
      method: 'PUT',
      headers: ADMIN_HEADERS,
      body: JSON.stringify({ targets: [{ provider: 'mock', model: 'mock-large' }] }),
    });
    const completion = await sdk().chat.completions.create({ ...MINIMAL_REQUEST, model: alias });

    expect(beforeReplacing.model).toBe('mock-small');
    expect(replaced.status).toBe(200);
    expect(completion.model).toBe('mock-large');
  });

  it('serves an alias right after it is created, even with its absence cached by an earlier call', async () => {
    const alias = `alias-${randomUUID()}`;
    const beforeCreating = await sdk()
      .chat.completions.create({ ...MINIMAL_REQUEST, model: alias })
      .then(
        () => undefined,
        (rejection: unknown) => rejection,
      );

    await createMockAlias(alias, 'mock-small');
    const completion = await sdk().chat.completions.create({ ...MINIMAL_REQUEST, model: alias });

    expect(beforeCreating).toBeInstanceOf(OpenAI.NotFoundError);
    expect(completion.model).toBe('mock-small');
  });

  it('answers the next call with model_not_found right after the alias is deleted, even with the alias cached', async () => {
    const alias = `alias-${randomUUID()}`;
    await createMockAlias(alias, 'mock-small');
    await sdk().chat.completions.create({ ...MINIMAL_REQUEST, model: alias });

    const deleted = await fetch(`${baseUrl}/admin/aliases/${alias}`, {
      method: 'DELETE',
      headers: { authorization: ADMIN_HEADERS.authorization },
    });
    const error = await sdk()
      .chat.completions.create({ ...MINIMAL_REQUEST, model: alias })
      .then(
        () => undefined,
        (rejection: unknown) => rejection,
      );

    expect(deleted.status).toBe(204);
    expect(error).toBeInstanceOf(OpenAI.NotFoundError);
    expect(error).toMatchObject({ status: 404, code: 'model_not_found', param: 'model' });
  });

  it('answers a model that is not an alias with an OpenAI NotFoundError, without calling the provider', async () => {
    const providerChat = vi.spyOn(mockProvider(), 'chat');

    try {
      const error = await sdk()
        .chat.completions.create({ ...MINIMAL_REQUEST, model: NOT_AN_ALIAS })
        .then(
          () => undefined,
          (rejection: unknown) => rejection,
        );

      expect(error).toBeInstanceOf(OpenAI.NotFoundError);
      expect(error).toMatchObject({
        status: 404,
        code: 'model_not_found',
        param: 'model',
        error: MODEL_NOT_FOUND,
      });
      expect(providerChat).not.toHaveBeenCalled();
    } finally {
      providerChat.mockRestore();
    }
  });

  it('answers 502 provider_error and logs an error for an alias whose provider is not configured', async () => {
    const requestId = `unconfigured-${randomUUID()}`;

    const error = await sdk()
      .chat.completions.create(
        { ...MINIMAL_REQUEST, model: UNCONFIGURED_PROVIDER_ALIAS },
        { headers: { 'x-request-id': requestId } },
      )
      .then(
        () => undefined,
        (rejection: unknown) => rejection,
      );

    expect(error).toBeInstanceOf(OpenAI.InternalServerError);
    expect(error).toMatchObject({ status: 502, error: PROVIDER_ERROR });
    expect(entriesOf(requestId, ERROR_LEVEL)).toMatchObject([
      {
        request_id: requestId,
        tenant_id: tenantId,
        code: 'provider_error',
        cause: 'ProviderNotConfiguredError',
      },
    ]);
  });

  it('caps the answer at max_completion_tokens sent through the official SDK', async () => {
    const completion = await sdk().chat.completions.create({
      ...MINIMAL_REQUEST,
      max_completion_tokens: COMPLETION_TOKEN_LIMIT,
    });

    expect(completion.choices[0]?.finish_reason).toBe('length');
    expect(completion.usage?.completion_tokens).toBe(COMPLETION_TOKEN_LIMIT);
  });

  function entriesOf(requestId: string, level: number): Record<string, unknown>[] {
    return logs
      .entries()
      .filter((entry) => entry.level === level && entry.request_id === requestId);
  }

  function completionEntriesOf(requestId: string): Record<string, unknown>[] {
    return entriesOf(requestId, INFO_LEVEL).filter((entry) => entry.msg === 'inference completed');
  }

  async function allLinesOf(requestId: string): Promise<string> {
    await logs.waitForLine(
      (line) =>
        line.includes(requestId) &&
        FINISHED_REQUEST_MESSAGES.some((message) => line.includes(message)),
    );
    return logs.lines().join('\n');
  }

  it('logs one completion line with the correlation ids, the route and usage, but neither prompt nor answer', async () => {
    const requestId = `logged-${randomUUID()}`;

    const completion = await sdk().chat.completions.create(
      { ...MARKED_REQUEST, model: 'rapido' },
      {
        headers: { 'x-request-id': requestId },
      },
    );

    const completionEntries = entriesOf(requestId, INFO_LEVEL).filter(
      (entry) => entry.msg === 'inference completed',
    );
    expect(completionEntries).toEqual([
      expect.objectContaining({
        request_id: requestId,
        tenant_id: tenantId,
        operation: 'chat',
        alias: 'rapido',
        provider: 'mock',
        model: 'mock-small',
        status: 200,
        stream: false,
        duration_ms: expect.any(Number) as number,
        prompt_tokens: completion.usage?.prompt_tokens,
        completion_tokens: MOCK_DEFAULT_COMPLETION_TOKENS,
        provider_request_id: expect.stringMatching(MOCK_REQUEST_ID) as string,
        cost_micro_usd: microUsdByHand(completion.usage, ONE_AND_TWO_DOLLARS_PER_MILLION),
      }),
    ]);
    expect(completionEntries[0]?.provider_request_id).not.toBe(requestId);
    expect(completionEntries[0]).not.toHaveProperty('time_to_first_token_ms');
    const answer = completion.choices[0]?.message.content ?? '';
    expect(answer).toMatch(/\S/);
    const allLines = await allLinesOf(requestId);
    expect(allLines).not.toContain(PROMPT_MARKER);
    expect(allLines).not.toContain(answer);
    expect(entriesOf(requestId, INFO_LEVEL).map((entry) => entry.msg)).not.toContain(
      'inference cancelled',
    );
  });

  it('streams to the official SDK the same text as the synchronous call, in chunks of one identified completion', async () => {
    const requestId = `streamed-${randomUUID()}`;
    const request = { ...MARKED_REQUEST, model: PRICED_ALIAS };
    const synchronous = await sdk().chat.completions.create(request);

    const { data: stream, response } = await sdk()
      .chat.completions.create(
        { ...request, stream: true },
        { headers: { 'x-request-id': requestId } },
      )
      .withResponse();
    const chunks: OpenAI.ChatCompletionChunk[] = [];
    for await (const chunk of stream) {
      chunks.push(chunk);
    }

    const text = chunks.map((chunk) => chunk.choices[0]?.delta.content ?? '').join('');
    expect(text).toMatch(/\S/);
    expect(text).toBe(synchronous.choices[0]?.message.content);
    const [first] = chunks;
    expect(first?.id).toMatch(COMPLETION_ID);
    expect(chunks.length).toBeGreaterThan(3);
    for (const chunk of chunks) {
      expect(chunk).toMatchObject({
        id: first?.id,
        object: 'chat.completion.chunk',
        created: NOW_UNIX_SECONDS,
        model: 'mock-small',
      });
      expect(chunk).not.toHaveProperty('usage');
    }
    expect(first?.choices[0]?.delta).toEqual({ role: 'assistant', content: '' });
    expect(chunks.at(-1)?.choices).toEqual([{ index: 0, delta: {}, finish_reason: 'stop' }]);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-cache');
    expect(response.headers.get('x-accel-buffering')).toBe('no');
    expect(response.headers.get('x-request-id')).toBe(requestId);
    expect(response.headers.get(GATEWAY_PROVIDER_HEADER)).toBe('mock');
    expect(response.headers.get(GATEWAY_COST_HEADER)).toBeNull();

    const allLines = await allLinesOf(requestId);
    expect(allLines).not.toContain(PROMPT_MARKER);
    expect(allLines).not.toContain(text);
    expect(allLines).not.toContain('chat.completion.chunk');
  });

  it('ends the stream with the usage of the synchronous call when the official SDK asks for include_usage, after choice chunks with usage null', async () => {
    const request = { ...MARKED_REQUEST, model: PRICED_ALIAS };
    const synchronous = await sdk().chat.completions.create(request);

    const stream = await sdk().chat.completions.create({
      ...request,
      stream: true,
      stream_options: { include_usage: true },
    });
    const chunks: OpenAI.ChatCompletionChunk[] = [];
    for await (const chunk of stream) {
      chunks.push(chunk);
    }

    const usageChunk = chunks.at(-1);
    expect(usageChunk?.choices).toEqual([]);
    expect(usageChunk?.usage).toEqual(synchronous.usage);
    const choiceChunks = chunks.slice(0, -1);
    expect(choiceChunks.length).toBeGreaterThan(3);
    for (const chunk of choiceChunks) {
      expect(chunk.choices).toHaveLength(1);
      expect(chunk.usage).toBeNull();
    }
  });

  it('logs one streamed completion with the tokens and the integer micro-USD cost of the same synchronous call', async () => {
    const synchronousId = `cost-synchronous-${randomUUID()}`;
    const streamedId = `cost-streamed-${randomUUID()}`;
    const request = { ...MINIMAL_REQUEST, model: PRICED_ALIAS };
    const synchronous = await sdk().chat.completions.create(request, {
      headers: { 'x-request-id': synchronousId },
    });

    const stream = await sdk().chat.completions.create(
      { ...request, stream: true },
      { headers: { 'x-request-id': streamedId } },
    );
    for await (const chunk of stream) {
      expect(chunk.object).toBe('chat.completion.chunk');
    }
    await allLinesOf(streamedId);

    const [synchronousEntry] = completionEntriesOf(synchronousId);
    const streamedEntries = completionEntriesOf(streamedId);
    expect(streamedEntries).toEqual([
      expect.objectContaining({
        operation: 'chat-stream',
        alias: PRICED_ALIAS,
        provider: 'mock',
        model: 'mock-small',
        status: 200,
        stream: true,
        duration_ms: expect.any(Number) as number,
        time_to_first_token_ms: expect.any(Number) as number,
        prompt_tokens: synchronous.usage?.prompt_tokens,
        completion_tokens: synchronous.usage?.completion_tokens,
        provider_request_id: expect.stringMatching(MOCK_REQUEST_ID) as string,
        cost_micro_usd: microUsdByHand(synchronous.usage, ONE_AND_TWO_DOLLARS_PER_MILLION),
      }),
    ]);
    expect(streamedEntries[0]?.cost_micro_usd).toBe(synchronousEntry?.cost_micro_usd);
    expect(Number.isInteger(streamedEntries[0]?.cost_micro_usd)).toBe(true);
    expect(streamedEntries[0]?.time_to_first_token_ms).toBeLessThanOrEqual(
      streamedEntries[0]?.duration_ms as number,
    );
  });

  it('serves the whole stream when the provider omits the usage, warning and logging unknown tokens and cost without prompt or deltas', async () => {
    const requestId = `usage-omitted-${randomUUID()}`;

    await withGateway(mockProviderBaseUrl(USAGE_OMITTED_SCENARIO), async (client) => {
      const stream = await client.chat.completions.create(
        {
          ...MARKED_REQUEST,
          model: PRICED_ALIAS,
          stream: true,
          stream_options: { include_usage: true },
        },
        { headers: { 'x-request-id': requestId } },
      );
      const chunks: OpenAI.ChatCompletionChunk[] = [];
      for await (const chunk of stream) {
        chunks.push(chunk);
      }
      const allLines = await allLinesOf(requestId);

      const text = chunks.map((chunk) => chunk.choices[0]?.delta.content ?? '').join('');
      expect(text).toMatch(/\S/);
      expect(chunks.at(-1)?.choices).toEqual([{ index: 0, delta: {}, finish_reason: 'stop' }]);
      expect(entriesOf(requestId, WARN_LEVEL)).toMatchObject([
        { msg: 'stream usage missing', provider: 'mock', model: 'mock-small' },
      ]);
      expect(completionEntriesOf(requestId)).toMatchObject([
        { stream: true, prompt_tokens: null, completion_tokens: null, cost_micro_usd: null },
      ]);
      expect(allLines).not.toContain(PROMPT_MARKER);
      expect(allLines).not.toContain(text);
    });
  });

  it('delivers the first deltas and then an OpenAI APIError when the provider cuts the stream in the middle, logging the stream failure without content nor a completion', async () => {
    const requestId = `stream-cut-${randomUUID()}`;

    await withGateway(mockProviderBaseUrl(STREAM_CUT_SCENARIO), async (client) => {
      const stream = await client.chat.completions.create(
        { ...MARKED_REQUEST, model: PRICED_ALIAS, stream: true },
        { headers: { 'x-request-id': requestId } },
      );
      const deltas: string[] = [];

      const error = await (async () => {
        for await (const chunk of stream) {
          deltas.push(chunk.choices[0]?.delta.content ?? '');
        }
      })().then(
        () => undefined,
        (rejection: unknown) => rejection,
      );
      const allLines = await allLinesOf(requestId);

      expect(error).toBeInstanceOf(OpenAI.APIError);
      expect(error).toMatchObject({ code: 'provider_error', message: PROVIDER_ERROR.message });
      const text = deltas.join('');
      expect(deltas.filter((delta) => delta !== '')).toHaveLength(STREAM_CUT_AFTER_CHUNKS);
      expect(entriesOf(requestId, ERROR_LEVEL)).toEqual([
        expect.objectContaining({
          msg: 'inference stream failed',
          operation: 'chat-stream',
          alias: PRICED_ALIAS,
          provider: 'mock',
          model: 'mock-small',
          failure_kind: 'network',
          duration_ms: expect.any(Number) as number,
          delivered_chunks: STREAM_CUT_AFTER_CHUNKS,
          provider_request_id: expect.stringMatching(MOCK_REQUEST_ID) as string,
        }),
      ]);
      expect(completionEntriesOf(requestId)).toEqual([]);
      expect(allLines).not.toContain(PROMPT_MARKER);
      expect(allLines).not.toContain(text);
    });
  });

  it('delivers the first chunk and then an OpenAI APIError provider_timeout when the provider goes idle past the limit, closing the provider connection', async () => {
    const requestId = `stream-idle-${randomUUID()}`;

    await withGateway(
      mockProviderBaseUrl(SLOW_CHUNKS_SCENARIO),
      async (client) => {
        const stream = await client.chat.completions.create(
          { ...MARKED_REQUEST, model: PRICED_ALIAS, stream: true },
          { headers: { 'x-request-id': requestId } },
        );
        const chunks: OpenAI.ChatCompletionChunk[] = [];

        const error = await (async () => {
          for await (const chunk of stream) {
            chunks.push(chunk);
          }
        })().then(
          () => undefined,
          (rejection: unknown) => rejection,
        );
        await allLinesOf(requestId);

        expect(error).toBeInstanceOf(OpenAI.APIError);
        expect(error).toMatchObject({
          code: 'provider_timeout',
          message: PROVIDER_TIMEOUT.message,
        });
        expect(chunks.map((chunk) => chunk.choices[0]?.delta)).toEqual([
          { role: 'assistant', content: '' },
        ]);
        expect(entriesOf(requestId, ERROR_LEVEL)).toEqual([
          expect.objectContaining({
            msg: 'inference stream failed',
            failure_kind: 'timeout',
            delivered_chunks: 0,
          }),
        ]);
        expect(
          await waitForMockProviderLogEntry(
            (line) => line.includes(requestId) && line.includes(MOCK_CLIENT_CLOSED_MESSAGE),
          ),
        ).toMatchObject({ client_request_id: requestId });
      },
      { PROVIDER_STREAM_IDLE_TIMEOUT_MS: SHORT_STREAM_IDLE_TIMEOUT_MS },
    );
  });

  it('serves a whole stream whose events keep coming within the idle limit, even when it outlasts the first-event timeout', async () => {
    await withGateway(
      mockProviderBaseUrl(STEADY_CHUNKS_SCENARIO),
      async (client) => {
        const startedAt = performance.now();
        const stream = await client.chat.completions.create({
          ...MINIMAL_REQUEST,
          model: PRICED_ALIAS,
          stream: true,
        });
        const chunks: OpenAI.ChatCompletionChunk[] = [];
        for await (const chunk of stream) {
          chunks.push(chunk);
        }

        expect(performance.now() - startedAt).toBeGreaterThan(Number(SHORT_STREAM_IDLE_TIMEOUT_MS));
        expect(chunks.at(-1)?.choices).toEqual([{ index: 0, delta: {}, finish_reason: 'stop' }]);
      },
      {
        PROVIDER_TIMEOUT_MS: SHORT_PROVIDER_TIMEOUT_MS,
        PROVIDER_STREAM_IDLE_TIMEOUT_MS: SHORT_STREAM_IDLE_TIMEOUT_MS,
      },
    );
  });

  it('answers stream_options sent without stream: true with a BadRequestError pointing to stream_options', async () => {
    const error = await sdk()
      .chat.completions.create({
        ...MINIMAL_REQUEST,
        model: PRICED_ALIAS,
        stream_options: { include_usage: true },
      })
      .then(
        () => undefined,
        (rejection: unknown) => rejection,
      );

    expect(error).toBeInstanceOf(OpenAI.BadRequestError);
    expect(error).toMatchObject({ status: 400, param: 'stream_options', code: 'invalid_value' });
  });

  it.each<
    [
      string,
      string | undefined,
      object,
      new (...args: never[]) => InstanceType<typeof OpenAI.APIError>,
      object,
    ]
  >([
    [
      'an unknown alias',
      undefined,
      { model: NOT_AN_ALIAS },
      OpenAI.NotFoundError,
      { status: 404, error: MODEL_NOT_FOUND },
    ],
    [
      'an invalid body',
      undefined,
      { temperature: 9 },
      OpenAI.BadRequestError,
      { status: 400, param: 'temperature' },
    ],
    [
      'a provider 500',
      'error=500',
      {},
      OpenAI.InternalServerError,
      { status: 502, error: PROVIDER_ERROR },
    ],
    [
      'a provider that starts later than the timeout',
      SLOW_FIRST_CHUNK_SCENARIO,
      {},
      OpenAI.InternalServerError,
      { status: 504, error: PROVIDER_TIMEOUT },
    ],
  ])(
    'answers a streamed request that fails before the first byte with a JSON error on %s',
    async (_case, scenario, fields, errorClass, expectedError) => {
      await withGateway(
        mockProviderBaseUrl(scenario),
        async (client) => {
          const error = await client.chat.completions
            .create({ ...MINIMAL_REQUEST, model: PRICED_ALIAS, ...fields, stream: true })
            .then(
              () => undefined,
              (rejection: unknown) => rejection,
            );

          expect(error).toBeInstanceOf(errorClass);
          expect(error).toMatchObject(expectedError);
          const { headers } = error as { headers: Headers };
          expect(headers.get('content-type')).toContain('application/json');
        },
        { PROVIDER_TIMEOUT_MS: SHORT_PROVIDER_TIMEOUT_MS },
      );
    },
  );

  it('closes the provider connection when an open stream is closed before its first event is read', async () => {
    const requestId = `unread-${randomUUID()}`;
    await withGateway(mockProviderBaseUrl(SLOW_CHUNKS_SCENARIO), async (_client, gateway) => {
      const stream = await gateway.get(StreamChatUseCase, { strict: false }).execute({
        tenant: { tenantId, apiKeyId: randomUUID(), keyPrefix: 'ptn_01234567' },
        requestId,
        request: { ...MINIMAL_REQUEST, model: PRICED_ALIAS },
        signal: new AbortController().signal,
      });

      stream.close();

      expect(
        await waitForMockProviderLogEntry(
          (line) => line.includes(requestId) && line.includes(MOCK_CLIENT_CLOSED_MESSAGE),
        ),
      ).toMatchObject({ client_request_id: requestId });
    });
  });

  it('keeps the prompt out of the log when the request fails validation', async () => {
    const requestId = `invalid-${randomUUID()}`;

    const error = await sdk()
      .post('/chat/completions', {
        body: { ...MARKED_REQUEST, temperature: PROMPT_MARKER },
        headers: { 'x-request-id': requestId },
      })
      .then(
        () => undefined,
        (rejection: unknown) => rejection,
      );

    expect(error).toBeInstanceOf(OpenAI.BadRequestError);
    expect(await allLinesOf(requestId)).not.toContain(PROMPT_MARKER);
  });

  it('keeps the prompt out of the log when an unexpected error escapes the provider', async () => {
    const requestId = `unexpected-${randomUUID()}`;
    const providerChat = vi
      .spyOn(mockProvider(), 'chat')
      .mockRejectedValueOnce(new Error('unexpected adapter failure'));

    try {
      const error = await sdk()
        .chat.completions.create(MARKED_REQUEST, { headers: { 'x-request-id': requestId } })
        .then(
          () => undefined,
          (rejection: unknown) => rejection,
        );

      expect(error).toBeInstanceOf(OpenAI.InternalServerError);
      expect(error).toMatchObject({ status: 500 });
      expect(entriesOf(requestId, ERROR_LEVEL)).toMatchObject([
        { request_id: requestId, tenant_id: tenantId },
      ]);
      expect(await allLinesOf(requestId)).not.toContain(PROMPT_MARKER);
    } finally {
      providerChat.mockRestore();
    }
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
          MOCK_PROVIDER_BASE_URL: mockProviderBaseUrl(`latency=${String(MOCK_LATENCY_MS)}`),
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

  async function cancellationLogsOf(requestId: string): Promise<Record<string, unknown>[]> {
    expect(
      await waitForMockProviderLogEntry(
        (line) => line.includes(requestId) && line.includes(MOCK_CLIENT_CLOSED_MESSAGE),
      ),
    ).toMatchObject({ client_request_id: requestId });
    await logs.waitForLine(
      (line) => line.includes(requestId) && line.includes('"msg":"inference cancelled"'),
    );
    const entries = logs.entries().filter((entry) => entry.request_id === requestId);
    expect(entries.filter((entry) => Number(entry.level) > INFO_LEVEL)).toEqual([]);
    expect(logs.lines().join('\n')).not.toContain(PROMPT_MARKER);
    return entries.filter((entry) => entry.msg === 'inference cancelled');
  }

  it.each<[string, string, boolean, object]>([
    ['a synchronous chat', SLOW_SCENARIO, false, { operation: 'chat' }],
    [
      'a stream before its first event',
      SLOW_FIRST_CHUNK_SCENARIO,
      true,
      { operation: 'chat-stream', delivered_chunks: 0 },
    ],
  ])(
    'aborts the provider call and logs a cancellation without errors when the SDK aborts %s',
    async (_case, scenario, stream, cancellation) => {
      const requestId = `cancelled-${randomUUID()}`;
      await withGateway(mockProviderBaseUrl(scenario), async (client) => {
        const error = await client.chat.completions
          .create(
            { ...MARKED_REQUEST, model: PRICED_ALIAS, stream },
            {
              headers: { 'x-request-id': requestId },
              signal: AbortSignal.timeout(SDK_ABORT_AFTER_MS),
            },
          )
          .then(
            () => undefined,
            (rejection: unknown) => rejection,
          );

        expect(error).toBeInstanceOf(OpenAI.APIUserAbortError);
        expect(await cancellationLogsOf(requestId)).toEqual([
          expect.objectContaining({
            level: INFO_LEVEL,
            alias: PRICED_ALIAS,
            duration_ms: expect.any(Number) as number,
            ...cancellation,
          }),
        ]);
      });
    },
  );

  it('closes the provider connection and logs a cancellation with the chunks delivered, without errors nor deltas, when the SDK aborts a stream in the middle', async () => {
    const requestId = `stream-cancelled-${randomUUID()}`;
    await withGateway(mockProviderBaseUrl(STEADY_CHUNKS_SCENARIO), async (client) => {
      const sdkCall = new AbortController();
      const stream = await client.chat.completions.create(
        { ...MARKED_REQUEST, model: PRICED_ALIAS, stream: true },
        { headers: { 'x-request-id': requestId }, signal: sdkCall.signal },
      );
      const deltas: string[] = [];

      for await (const chunk of stream) {
        const content = chunk.choices[0]?.delta.content ?? '';
        if (content !== '') {
          deltas.push(content);
        }
        if (deltas.length === SDK_ABORT_AFTER_DELTAS) {
          sdkCall.abort();
        }
      }

      expect(deltas).toHaveLength(SDK_ABORT_AFTER_DELTAS);
      expect(await cancellationLogsOf(requestId)).toEqual([
        expect.objectContaining({
          level: INFO_LEVEL,
          operation: 'chat-stream',
          alias: PRICED_ALIAS,
          duration_ms: expect.any(Number) as number,
          delivered_chunks: SDK_ABORT_AFTER_DELTAS,
        }),
      ]);
      expect(logs.lines().join('\n')).not.toContain(deltas.join(''));
    });
  });

  it.each<
    [
      string,
      () => string,
      Record<string, string>,
      number,
      typeof PROVIDER_ERROR,
      Record<string, unknown>,
    ]
  >([
    [
      'a provider 500',
      () => mockProviderBaseUrl('error=500'),
      {},
      502,
      PROVIDER_ERROR,
      { failure_kind: 'http_status', provider_status: 500 },
    ],
    [
      'a provider 503',
      () => mockProviderBaseUrl('error=503'),
      {},
      502,
      PROVIDER_ERROR,
      { failure_kind: 'http_status', provider_status: 503 },
    ],
    [
      'a provider 429, which the client did not cause',
      () => mockProviderBaseUrl('error=429'),
      {},
      502,
      PROVIDER_ERROR,
      {
        failure_kind: 'http_status',
        provider_status: 429,
        provider_error_code: 'rate_limit_exceeded',
      },
    ],
    [
      'a provider nobody listens on',
      () => UNREACHABLE_PROVIDER_BASE_URL,
      {},
      502,
      PROVIDER_ERROR,
      { failure_kind: 'network' },
    ],
    [
      'a provider slower than the timeout',
      () => mockProviderBaseUrl('error=timeout'),
      { PROVIDER_TIMEOUT_MS: SHORT_PROVIDER_TIMEOUT_MS },
      504,
      PROVIDER_TIMEOUT,
      { failure_kind: 'timeout' },
    ],
  ])(
    'answers %s for a priced alias with a generic OpenAI server error, no cost header, and logs it without the prompt',
    async (_case, providerBaseUrl, overrides, status, expectedError, providerFailure) => {
      const failingApp = await createApp(
        environmentWith({ MOCK_PROVIDER_BASE_URL: providerBaseUrl(), ...overrides }),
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
            { ...MARKED_REQUEST, model: PRICED_ALIAS },
            { headers: { 'x-request-id': requestId } },
          )
          .then(
            () => undefined,
            (rejection: unknown) => rejection,
          );

        expect(error).toBeInstanceOf(OpenAI.InternalServerError);
        expect(error).toMatchObject({ status, error: expectedError });
        const errorHeaders =
          error instanceof OpenAI.InternalServerError ? error.headers : undefined;
        expect(errorHeaders?.get(GATEWAY_COST_HEADER)).toBeNull();
        expect(entriesOf(requestId, ERROR_LEVEL)).toMatchObject([
          { request_id: requestId, tenant_id: tenantId, code: expectedError.code },
        ]);
        const providerFailureEntries = entriesOf(requestId, WARN_LEVEL);
        expect(providerFailureEntries).toMatchObject([
          {
            msg: 'provider call failed',
            request_id: requestId,
            tenant_id: tenantId,
            alias: PRICED_ALIAS,
            duration_ms: expect.any(Number) as number,
          },
        ]);
        const [{ failure_kind, provider_status, provider_error_code } = {}] =
          providerFailureEntries;
        expect({ failure_kind, provider_status, provider_error_code }).toEqual(providerFailure);
        expect(await allLinesOf(requestId)).not.toContain(PROMPT_MARKER);
      } finally {
        await failingApp.close();
      }
    },
  );
});
