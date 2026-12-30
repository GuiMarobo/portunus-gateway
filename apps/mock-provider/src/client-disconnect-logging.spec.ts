import type { IncomingMessage } from 'node:http';
import OpenAI from 'openai';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type LogEntry, MemoryLogDestination } from './testing/memory-log-destination';
import { type RunningMock, startMock } from './testing/running-mock';

const INFO_LEVEL = 30;
const CLIENT_CLOSED_MESSAGE = 'client closed the connection before the response finished';
const REQUEST_ID = 'gateway-request-1';
const PROMPT_MARKER = 'PROMPT-MARKER-41d8';
const BASE_REQUEST = {
  model: 'any-model-name',
  messages: [{ role: 'user' as const, content: PROMPT_MARKER }],
};

describe('client disconnect logging', () => {
  let logs: MemoryLogDestination;
  let mock: RunningMock;

  beforeEach(async () => {
    logs = new MemoryLogDestination();
    mock = await startMock({}, logs);
  });

  afterEach(async () => {
    await mock.close();
  });

  function clientFor(scenario: string): OpenAI {
    return new OpenAI({
      baseURL: `${mock.baseUrl}/v1`,
      apiKey: 'test-key',
      maxRetries: 0,
      defaultHeaders: { 'x-request-id': REQUEST_ID, 'x-mock-scenario': scenario },
    });
  }

  function requestBodyReceived(): Promise<void> {
    return new Promise((resolve) => {
      mock.app.server.server.once('request', (request: IncomingMessage) => {
        request.once('end', resolve);
      });
    });
  }

  function disconnects(): LogEntry[] {
    return logs.entries().filter((entry) => entry.msg === CLIENT_CLOSED_MESSAGE);
  }

  it.each([['latency=20000'], ['error=timeout']])(
    'logs the received request id when the client leaves while the mock waits on %s',
    async (scenario) => {
      const client = new AbortController();
      const received = requestBodyReceived();
      const answer = clientFor(scenario).chat.completions.create(BASE_REQUEST, {
        signal: client.signal,
      });
      const rejected = expect(answer).rejects.toBeInstanceOf(OpenAI.APIUserAbortError);
      await received;

      client.abort();
      await rejected;
      await logs.waitForLine((line) => line.includes(CLIENT_CLOSED_MESSAGE));

      expect(disconnects()).toMatchObject([{ level: INFO_LEVEL, client_request_id: REQUEST_ID }]);
      expect(logs.lines().join('\n')).not.toContain(PROMPT_MARKER);
    },
  );

  it('logs the received request id and the chunks already sent when the client leaves mid-stream', async () => {
    const client = new AbortController();
    const stream = await clientFor('chunk-delay=20000').chat.completions.create(
      { ...BASE_REQUEST, stream: true },
      { signal: client.signal },
    );

    for await (const chunk of stream) {
      expect(chunk.choices[0]?.delta.role).toBe('assistant');
      client.abort();
    }
    await logs.waitForLine((line) => line.includes(CLIENT_CLOSED_MESSAGE));

    expect(disconnects()).toMatchObject([
      { level: INFO_LEVEL, client_request_id: REQUEST_ID, chunks_sent: 1 },
    ]);
    expect(logs.lines().join('\n')).not.toContain(PROMPT_MARKER);
  });

  it.each([
    ['the stream finishes', ''],
    ['the mock itself cuts the stream', 'error=stream-cut;cut-after=2'],
  ])('logs no client disconnect when %s', async (_case, scenario) => {
    const stream = await clientFor(scenario).chat.completions.create({
      ...BASE_REQUEST,
      stream: true,
    });

    await drain(stream);
    await mock.close();

    expect(disconnects()).toEqual([]);
  });
});

async function drain(stream: AsyncIterable<unknown>): Promise<void> {
  const iterator = stream[Symbol.asyncIterator]();
  try {
    while ((await iterator.next()).done !== true);
  } catch {
    return;
  }
}
