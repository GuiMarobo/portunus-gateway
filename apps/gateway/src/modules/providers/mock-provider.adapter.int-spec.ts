import {
  createServer,
  type IncomingHttpHeaders,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { performance } from 'node:perf_hooks';
import { afterEach, describe, expect, it } from 'vitest';
import { mockProviderBaseUrl } from '../../testing/mock-provider';
import { UNREACHABLE_PROVIDER_BASE_URL } from '../../testing/test-environment';
import type { ChatRequest } from '../inference/domain/chat-request';
import type { ProviderCallContext } from './domain/llm-provider';
import { ProviderNetworkError } from './domain/provider-network.error';
import { ProviderStatusError } from './domain/provider-status.error';
import { ProviderTimeoutError } from './domain/provider-timeout.error';
import { MockProviderAdapter } from './infrastructure/mock-provider.adapter';

const PROVIDER_API_KEY = 'integration-test-provider-key';
const GATEWAY_REQUEST_ID = 'gateway-request-0123';
const DEFAULT_TIMEOUT_MS = 5_000;
const SHORT_TIMEOUT_MS = 300;
const TIMEOUT_TOLERANCE_MS = 1_500;
const CALLER_ABORT_AFTER_MS = 100;
const MOCK_DEFAULT_COMPLETION_TOKENS = 16;
const ERROR_BODY_CHUNK_BYTES = 128 * 1024;
const PROVIDER_REQUEST_ID = /^req_[0-9a-f]{32}$/;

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

function adapter(baseUrl: string, timeoutMs = DEFAULT_TIMEOUT_MS): MockProviderAdapter {
  return new MockProviderAdapter({ baseUrl, apiKey: PROVIDER_API_KEY, timeoutMs });
}

function callContext(signal = new AbortController().signal): ProviderCallContext {
  return {
    tenantId: '0199a000-0000-7000-8000-000000000002',
    requestId: GATEWAY_REQUEST_ID,
    signal,
  };
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the provider call to reject');
}

describe('MockProviderAdapter', () => {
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
      max_tokens: 32,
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
});
