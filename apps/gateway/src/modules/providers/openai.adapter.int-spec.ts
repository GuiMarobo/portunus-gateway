import {
  createServer,
  type IncomingHttpHeaders,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { performance } from 'node:perf_hooks';
import { inspect } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { mockProviderBaseUrl } from '../../testing/mock-provider';
import { UNREACHABLE_PROVIDER_BASE_URL } from '../../testing/test-environment';
import type { ChatRequest } from '../inference/domain/chat-request';
import type { ProviderCallContext, ProviderStreamEvent } from './domain/llm-provider';
import type { ProviderError } from './domain/provider.error';
import { ProviderInvalidResponseError } from './domain/provider-invalid-response.error';
import { ProviderNetworkError } from './domain/provider-network.error';
import { ProviderStatusError } from './domain/provider-status.error';
import { ProviderTimeoutError } from './domain/provider-timeout.error';
import { OpenAiAdapter } from './infrastructure/openai.adapter';

const PROVIDER_API_KEY = 'integration-test-provider-key';
const GATEWAY_REQUEST_ID = 'gateway-request-0123';
const DEFAULT_TIMEOUT_MS = 5_000;
const SHORT_TIMEOUT_MS = 300;
const TRICKLE_INTERVAL_MS = 50;
const TIMEOUT_TOLERANCE_MS = 1_500;
const CALLER_ABORT_AFTER_MS = 100;
const MOCK_DEFAULT_COMPLETION_TOKENS = 16;
const MOCK_ROLE_DELTAS = 1;
const DELTAS_BEFORE_CUT = 3;
const SLOW_TOKENS = 5;
const SLOW_CHUNK_DELAY_MS = 100;
const GENERATED_TEXT = 'generated secret';
const ERROR_BODY_CHUNK_BYTES = 128 * 1024;
const PROVIDER_REQUEST_ID = /^req_[0-9a-f]{32}$/;

const EVENT_STREAM_HEADERS = { 'content-type': 'text/event-stream; charset=utf-8' };

const MINIMAL_REQUEST: ChatRequest = {
  model: 'gpt-4o-mini',
  messages: [{ role: 'user', content: 'Hello from the adapter test' }],
};

interface ReceivedRequest {
  readonly method: string | undefined;
  readonly url: string | undefined;
  readonly headers: IncomingHttpHeaders;
  readonly body: unknown;
}

interface TestProvider {
  readonly baseUrl: string;
  readonly received: ReceivedRequest[];
}

function promiseWithResolver(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolvePromise: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    resolvePromise = resolve;
  });
  return { promise, resolve: resolvePromise };
}

function contentChunk(content: string): object {
  return { model: 'gpt-4o-mini', choices: [{ index: 0, delta: { content } }] };
}

function sseEvent(data: object): string {
  return `data: ${JSON.stringify(data)}\n\n`;
}

function adapter(
  baseUrl: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  streamIdleTimeoutMs = DEFAULT_TIMEOUT_MS,
): OpenAiAdapter {
  return new OpenAiAdapter({ baseUrl, apiKey: PROVIDER_API_KEY, timeoutMs, streamIdleTimeoutMs });
}

function callContext(signal = new AbortController().signal): ProviderCallContext {
  return {
    tenantId: '0199a000-0000-7000-8000-000000000002',
    requestId: GATEWAY_REQUEST_ID,
    signal,
  };
}

async function eventsOf(
  events: AsyncIterable<ProviderStreamEvent>,
): Promise<ProviderStreamEvent[]> {
  const received: ProviderStreamEvent[] = [];
  for await (const event of events) {
    received.push(event);
  }
  return received;
}

async function eventsUntilFailure(
  events: AsyncIterable<ProviderStreamEvent>,
): Promise<{ readonly events: ProviderStreamEvent[]; readonly error: unknown }> {
  const received: ProviderStreamEvent[] = [];
  const error = await rejectionOf(
    (async () => {
      for await (const event of events) {
        received.push(event);
      }
    })(),
  );
  return { events: received, error };
}

function textOf(events: readonly ProviderStreamEvent[]): string {
  return events.map((event) => (event.kind === 'content-delta' ? event.content : '')).join('');
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the provider call to reject');
}

describe('OpenAiAdapter', () => {
  let testServer: Server | undefined;

  afterEach(async () => {
    testServer?.closeAllConnections();
    await new Promise<void>((resolve) => {
      if (testServer === undefined) {
        resolve();
        return;
      }
      testServer.close(() => {
        resolve();
      });
    });
    testServer = undefined;
  });

  async function startTestProvider(
    respond: (response: ServerResponse) => void,
  ): Promise<TestProvider> {
    const received: ReceivedRequest[] = [];
    const server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        received.push({
          method: request.method,
          url: request.url,
          headers: request.headers,
          body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
        });
        respond(response);
      });
    });
    testServer = server;
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    return { baseUrl: `http://127.0.0.1:${String(port)}/v1`, received };
  }

  async function startEndlessStream(): Promise<
    TestProvider & { readonly connectionClosed: Promise<void> }
  > {
    const { promise: connectionClosed, resolve: reportClosed } = promiseWithResolver();
    const provider = await startTestProvider((response) => {
      response.once('close', reportClosed);
      response.writeHead(200, EVENT_STREAM_HEADERS);
      response.write(['one', 'two', 'three'].map((word) => sseEvent(contentChunk(word))).join(''));
    });
    return { ...provider, connectionClosed };
  }

  it('translates the mock chat completion into the domain completion', async () => {
    const completion = await adapter(mockProviderBaseUrl()).chat(MINIMAL_REQUEST, callContext());

    expect(completion).toMatchObject({
      finishReason: 'stop',
      model: 'gpt-4o-mini',
      usage: { completionTokens: MOCK_DEFAULT_COMPLETION_TOKENS },
    });
    expect(completion.content).toMatch(/\S/);
    expect(completion.usage.promptTokens).toBeGreaterThan(0);
    expect(completion.providerRequestId).toMatch(PROVIDER_REQUEST_ID);
  });

  it('sends only the validated fields, the provider key and the gateway request id', async () => {
    const provider = await startTestProvider((response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          model: 'gpt-4o-mini',
          choices: [{ message: { role: 'assistant', content: 'Hi' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
      );
    });

    await adapter(provider.baseUrl).chat(
      {
        model: 'gpt-4o-mini',
        messages: [
          { role: 'system', content: 'Be brief' },
          { role: 'user', content: 'Hi', name: 'ana' },
        ],
        temperature: 0.2,
        topP: 0.9,
        maxTokens: 32,
        stop: ['\n'],
        presencePenalty: 0.1,
        frequencyPenalty: 0.3,
        user: 'end-user-7',
      },
      callContext(),
    );

    expect(provider.received).toHaveLength(1);
    expect(provider.received[0]).toMatchObject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: {
        authorization: `Bearer ${PROVIDER_API_KEY}`,
        'content-type': 'application/json',
        'x-request-id': GATEWAY_REQUEST_ID,
      },
    });
    expect(provider.received[0]?.body).toEqual({
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: 'Be brief' },
        { role: 'user', content: 'Hi', name: 'ana' },
      ],
      temperature: 0.2,
      top_p: 0.9,
      max_completion_tokens: 32,
      stop: ['\n'],
      presence_penalty: 0.1,
      frequency_penalty: 0.3,
      user: 'end-user-7',
    });
  });

  it.each([
    ['error=500', 500, undefined],
    ['error=429', 429, 'rate_limit_exceeded'],
  ])('classifies the mock scenario %s as a status error', async (scenario, status, code) => {
    const error = await rejectionOf(
      adapter(mockProviderBaseUrl(scenario)).chat(MINIMAL_REQUEST, callContext()),
    );

    expect(error).toBeInstanceOf(ProviderStatusError);
    expect(error).toMatchObject({ status, code });
  });

  it('gives up when the provider takes longer than the configured timeout', async () => {
    const startedAt = performance.now();

    const error = await rejectionOf(
      adapter(mockProviderBaseUrl('error=timeout'), SHORT_TIMEOUT_MS).chat(
        MINIMAL_REQUEST,
        callContext(),
      ),
    );

    const elapsedMs = performance.now() - startedAt;
    expect(error).toBeInstanceOf(ProviderTimeoutError);
    expect(elapsedMs).toBeGreaterThanOrEqual(SHORT_TIMEOUT_MS);
    expect(elapsedMs).toBeLessThan(SHORT_TIMEOUT_MS + TIMEOUT_TOLERANCE_MS);
  });

  it('propagates an abort by the caller as the caller abort, not as a provider timeout', async () => {
    const caller = new AbortController();
    setTimeout(() => {
      caller.abort();
    }, CALLER_ABORT_AFTER_MS);

    const error = await rejectionOf(
      adapter(mockProviderBaseUrl('error=timeout')).chat(
        MINIMAL_REQUEST,
        callContext(caller.signal),
      ),
    );

    expect(error).not.toBeInstanceOf(ProviderTimeoutError);
    expect(error).toHaveProperty('name', 'AbortError');
  });

  it('classifies a provider that refuses the connection as a network failure', async () => {
    const error = await rejectionOf(
      adapter(UNREACHABLE_PROVIDER_BASE_URL).chat(MINIMAL_REQUEST, callContext()),
    );

    expect(error).toBeInstanceOf(ProviderNetworkError);
  });

  it('reads only the beginning of an error body that never ends', async () => {
    const provider = await startTestProvider((response) => {
      response.writeHead(500, { 'content-type': 'application/json' });
      response.write('x'.repeat(ERROR_BODY_CHUNK_BYTES));
    });

    const error = await rejectionOf(adapter(provider.baseUrl).chat(MINIMAL_REQUEST, callContext()));

    expect(error).toBeInstanceOf(ProviderStatusError);
    expect(error).toMatchObject({ status: 500, code: undefined });
  });

  describe('chat stream', () => {
    it('resolves with the model and provider request id before any event is consumed', async () => {
      const stream = await adapter(mockProviderBaseUrl()).chatStream(
        MINIMAL_REQUEST,
        callContext(),
      );

      expect(stream.model).toBe('gpt-4o-mini');
      expect(stream.providerRequestId).toMatch(PROVIDER_REQUEST_ID);
    });

    it('delivers the mock answer in deltas, then the finish reason and the usage', async () => {
      const provider = adapter(mockProviderBaseUrl());
      const completion = await provider.chat(MINIMAL_REQUEST, callContext());

      const stream = await provider.chatStream(MINIMAL_REQUEST, callContext());
      const events = await eventsOf(stream.events);

      expect(stream.model).toBe('gpt-4o-mini');
      expect(stream.providerRequestId).toMatch(PROVIDER_REQUEST_ID);
      expect(textOf(events)).toBe(completion.content);
      expect(events.map(({ kind }) => kind)).toEqual([
        ...Array<string>(MOCK_ROLE_DELTAS + MOCK_DEFAULT_COMPLETION_TOKENS).fill('content-delta'),
        'finish',
        'usage',
      ]);
      expect(events.slice(-2)).toEqual([
        { kind: 'finish', finishReason: 'stop' },
        { kind: 'usage', usage: completion.usage },
      ]);
    });

    it.each([
      ['error=500', new ProviderStatusError(500, undefined)],
      ['error=429', new ProviderStatusError(429, 'rate_limit_exceeded')],
      [`ttfb=${String(SHORT_TIMEOUT_MS * 3)}`, new ProviderTimeoutError()],
    ])('does not open under the mock scenario %s', async (scenario, expected) => {
      const error = await rejectionOf(
        adapter(mockProviderBaseUrl(scenario), SHORT_TIMEOUT_MS).chatStream(
          MINIMAL_REQUEST,
          callContext(),
        ),
      );

      expect(error).toStrictEqual(expected);
    });

    it.each<[string, (response: ServerResponse) => void, ProviderError]>([
      [
        'answers with a body that is not an event stream',
        (response) => {
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(sseEvent(contentChunk('Hi')));
        },
        new ProviderInvalidResponseError(),
      ],
      [
        'ends the body without any event',
        (response) => {
          response.writeHead(200, EVENT_STREAM_HEADERS);
          response.end();
        },
        new ProviderInvalidResponseError(),
      ],
      [
        'starts with an event that is not a valid chunk',
        (response) => {
          response.writeHead(200, EVENT_STREAM_HEADERS);
          response.end(sseEvent({ model: 'gpt-4o-mini' }));
        },
        new ProviderInvalidResponseError(),
      ],
      [
        'drops the connection after the headers',
        (response) => {
          response.writeHead(200, EVENT_STREAM_HEADERS);
          response.write(': connected\n\n', () => {
            response.destroy();
          });
        },
        new ProviderNetworkError(),
      ],
    ])('does not open when the provider %s', async (_case, respond, expected) => {
      const provider = await startTestProvider(respond);

      const error = await rejectionOf(
        adapter(provider.baseUrl).chatStream(MINIMAL_REQUEST, callContext()),
      );

      expect(error).toStrictEqual(expected);
    });

    it('keeps delivering a generation that outlasts the timeout of the first event', async () => {
      const stream = await adapter(
        mockProviderBaseUrl(
          `tokens=${String(SLOW_TOKENS)};chunk-delay=${String(SLOW_CHUNK_DELAY_MS)}`,
        ),
        SHORT_TIMEOUT_MS,
      ).chatStream(MINIMAL_REQUEST, callContext());

      const events = await eventsOf(stream.events);

      expect(events.at(-1)?.kind).toBe('usage');
    });

    it('times out a provider that keeps sending bytes of an event it never finishes, and closes the connection', async () => {
      const { promise: connectionClosed, resolve: reportClosed } = promiseWithResolver();
      const provider = await startTestProvider((response) => {
        const trickle = setInterval(() => {
          response.write('x');
        }, TRICKLE_INTERVAL_MS);
        response.once('close', () => {
          clearInterval(trickle);
          reportClosed();
        });
        response.writeHead(200, EVENT_STREAM_HEADERS);
        response.write(`${sseEvent(contentChunk('one'))}data: `);
      });
      const stream = await adapter(
        provider.baseUrl,
        DEFAULT_TIMEOUT_MS,
        SHORT_TIMEOUT_MS,
      ).chatStream(MINIMAL_REQUEST, callContext());

      const { events, error } = await eventsUntilFailure(stream.events);

      expect(events).toEqual([{ kind: 'content-delta', content: 'one' }]);
      expect(error).toStrictEqual(new ProviderTimeoutError());
      await connectionClosed;
    });

    it('stops at the caller abort, even with deltas already received, and closes the connection', async () => {
      const provider = await startEndlessStream();
      const caller = new AbortController();
      const stream = await adapter(provider.baseUrl).chatStream(
        MINIMAL_REQUEST,
        callContext(caller.signal),
      );
      const received: ProviderStreamEvent[] = [];

      const error = await rejectionOf(
        (async () => {
          for await (const event of stream.events) {
            received.push(event);
            caller.abort();
          }
        })(),
      );

      expect(received).toEqual([{ kind: 'content-delta', content: 'one' }]);
      expect(error).toHaveProperty('name', 'AbortError');
      await provider.connectionClosed;
    });

    it.each([
      ['the consumer stops iterating', () => undefined],
      [
        'the consumer stops iterating after the caller aborts',
        (caller: AbortController) => {
          caller.abort();
        },
      ],
    ])('closes the connection quietly when %s', async (_case, beforeStopping) => {
      const provider = await startEndlessStream();
      const caller = new AbortController();
      const stream = await adapter(provider.baseUrl).chatStream(
        MINIMAL_REQUEST,
        callContext(caller.signal),
      );

      for await (const event of stream.events) {
        expect(event).toEqual({ kind: 'content-delta', content: 'one' });
        beforeStopping(caller);
        break;
      }

      await provider.connectionClosed;
    });

    it('delivers the deltas received before the mock cuts the connection, then fails', async () => {
      const stream = await adapter(
        mockProviderBaseUrl(`error=stream-cut;cut-after=${String(DELTAS_BEFORE_CUT)}`),
      ).chatStream(MINIMAL_REQUEST, callContext());

      const { events, error } = await eventsUntilFailure(stream.events);

      expect(events.map(({ kind }) => kind)).toEqual(
        Array<string>(MOCK_ROLE_DELTAS + DELTAS_BEFORE_CUT).fill('content-delta'),
      );
      expect(textOf(events)).toMatch(/\S/);
      expect(error).toStrictEqual(new ProviderNetworkError());
    });

    it.each([
      ['the body ends without [DONE]', ''],
      ['a chunk is invalid', sseEvent({ content: GENERATED_TEXT })],
      ['an event is above the size ceiling', `data: ${GENERATED_TEXT.repeat(100_000)}\n\n`],
      ['[DONE] arrives before any chunk with finish_reason', 'data: [DONE]\n\n'],
    ])('fails as an invalid response, without content, when %s', async (_case, ending) => {
      const provider = await startTestProvider((response) => {
        response.writeHead(200, EVENT_STREAM_HEADERS);
        response.end(sseEvent(contentChunk('Hi')) + ending);
      });
      const stream = await adapter(provider.baseUrl).chatStream(MINIMAL_REQUEST, callContext());

      const { events, error } = await eventsUntilFailure(stream.events);

      expect(events).toEqual([{ kind: 'content-delta', content: 'Hi' }]);
      expect(error).toStrictEqual(new ProviderInvalidResponseError());
      expect(inspect(error)).not.toContain(GENERATED_TEXT);
    });
  });
});
