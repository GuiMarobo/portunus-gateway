import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderStreamEvent } from '../domain/llm-provider';
import { openAiStreamChunksFrom, providerStreamEventsFrom } from './openai-chat-stream';
import { StreamDeadline } from './stream-deadline';

const TIMEOUTS = { firstEventMs: 1_000, idleMs: 1_000 };

const COMPLETE_STREAM = [
  { model: 'gpt-4o-mini', choices: [{ index: 0, delta: { content: 'Hi' } }] },
  { model: 'gpt-4o-mini', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
]
  .map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`)
  .concat('data: [DONE]\n\n')
  .join('');

function bodyOf(text: string): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  });
}

async function openedStream(caller: AbortSignal): Promise<{
  readonly events: AsyncGenerator<ProviderStreamEvent, void, undefined>;
  readonly deadline: StreamDeadline;
}> {
  const deadline = new StreamDeadline(TIMEOUTS, caller);
  deadline.awaitFirstEvent();
  const chunks = openAiStreamChunksFrom(bodyOf(COMPLETE_STREAM));
  const firstChunk = await chunks.next();
  if (firstChunk.done === true) {
    throw new Error('the test stream has no first chunk');
  }
  deadline.eventReceived();
  return {
    events: providerStreamEventsFrom(firstChunk.value, chunks, { caller, deadline }),
    deadline,
  };
}

async function readToTheEnd(events: AsyncIterable<ProviderStreamEvent>): Promise<void> {
  const received: ProviderStreamEvent[] = [];
  for await (const event of events) {
    received.push(event);
  }
  expect(received.at(-1)).toEqual({ kind: 'finish', finishReason: 'stop' });
}

describe('provider stream deadline', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each<
    [string, (events: AsyncIterable<ProviderStreamEvent>, caller: AbortController) => Promise<void>]
  >([
    ['the stream is read to the end', (events) => readToTheEnd(events)],
    [
      'the caller closes a stream nobody read',
      (_events, caller) => {
        caller.abort();
        return Promise.resolve();
      },
    ],
  ])('leaves no timer pending once %s', async (_case, finish) => {
    const caller = new AbortController();
    const { events, deadline } = await openedStream(caller.signal);

    await finish(events, caller);
    await vi.advanceTimersByTimeAsync(TIMEOUTS.idleMs);

    expect(vi.getTimerCount()).toBe(0);
    expect(deadline.expired).toBe(false);
  });

  it('fires and leaves no timer pending when idle time elapses without a new event', async () => {
    const caller = new AbortController();
    const { deadline } = await openedStream(caller.signal);

    await vi.advanceTimersByTimeAsync(TIMEOUTS.idleMs);

    expect(vi.getTimerCount()).toBe(0);
    expect(deadline.expired).toBe(true);
  });
});
