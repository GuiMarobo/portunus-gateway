import { EventEmitter } from 'node:events';
import { setImmediate as pendingWorkDone } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { ProviderNetworkError } from '../../providers/domain/provider-network.error';
import type { ChatStream, ChatStreamEvent } from '../domain/chat-stream';
import type { ChunkFormat } from './chat-completion-chunk.response';
import {
  type EventStreamResponse,
  type HijackableReply,
  sendChatStream,
} from './chat-stream.writer';

const REQUEST_ID = 'req-1';
const NO_USAGE: ChunkFormat = { includeUsage: false };

class FakeSocketResponse extends EventEmitter implements EventStreamResponse {
  readonly written: string[] = [];
  state: 'open' | 'ended' | 'destroyed' = 'open';
  destroyed = false;

  constructor(
    private readonly acceptsMore: boolean,
    private readonly closesOnWriteNumber?: number,
  ) {
    super();
  }

  writeHead(): void {
    return;
  }

  write(event: string): boolean {
    this.written.push(event);
    if (this.written.length === this.closesOnWriteNumber) {
      this.closeByClient();
    }
    return this.acceptsMore;
  }

  closeByClient(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.emit('close');
  }

  end(): void {
    this.state = 'ended';
  }

  destroy(): void {
    this.state = 'destroyed';
  }
}

class HeaderRejectingResponse extends FakeSocketResponse {
  override writeHead(): void {
    throw HEADER_FAILURE;
  }
}

const HEADER_FAILURE = new Error('invalid header');

async function finishedSoon(sending: Promise<void>): Promise<'finished' | 'still sending'> {
  return Promise.race([
    sending.then(() => 'finished' as const),
    pendingWorkDone().then(() => 'still sending' as const),
  ]);
}

class FakeReply implements HijackableReply {
  hijacked = false;

  constructor(readonly raw: FakeSocketResponse) {}

  hijack(): void {
    this.hijacked = true;
  }
}

class FakeStream implements ChatStream {
  readonly id = 'chatcmpl-0123456789ABCDEFGHIJKLMN';
  readonly created = 1796205600;
  readonly model = 'mock-small';
  readonly provider = 'mock';
  readonly events: AsyncIterable<ChatStreamEvent>;
  readonly close = (): void => {
    this.closed = true;
  };
  closed = false;
  released = false;
  requestedEvents = 0;

  constructor(private readonly failure?: Error) {
    this.events = this.deliver();
  }

  private async *deliver(): AsyncGenerator<ChatStreamEvent, void, undefined> {
    try {
      this.requestedEvents += 1;
      yield await Promise.resolve({ kind: 'content-delta', content: 'Hello' });
      this.requestedEvents += 1;
      if (this.failure !== undefined) {
        throw this.failure;
      }
      yield { kind: 'end', finishReason: 'stop', usage: undefined };
    } finally {
      this.released = true;
    }
  }
}

describe('sendChatStream', () => {
  it('asks for the next event only after the socket drained the previous one', async () => {
    const response = new FakeSocketResponse(false);
    const stream = new FakeStream();

    const sending = sendChatStream(new FakeReply(response), REQUEST_ID, stream, NO_USAGE);
    const progress: { written: number; requested: number }[] = [];
    while (response.state === 'open' && progress.length < 5) {
      await pendingWorkDone();
      progress.push({ written: response.written.length, requested: stream.requestedEvents });
      response.emit('drain');
      await pendingWorkDone();
    }
    await sending;

    expect(progress).toEqual([
      { written: 1, requested: 0 },
      { written: 2, requested: 1 },
      { written: 3, requested: 2 },
      { written: 4, requested: 2 },
    ]);
    expect(response.state).toBe('ended');
  });

  it.each([
    ['while the writer waits for it to drain', undefined],
    ['inside the write it then refuses', 2],
  ])(
    'stops asking for events and releases them without writing anything else when the client closes the socket %s',
    async (_case, closesOnWriteNumber) => {
      const response = new FakeSocketResponse(false, closesOnWriteNumber);
      const stream = new FakeStream();
      const sending = sendChatStream(new FakeReply(response), REQUEST_ID, stream, NO_USAGE);
      await pendingWorkDone();
      response.emit('drain');
      await pendingWorkDone();

      response.closeByClient();

      expect(await finishedSoon(sending)).toBe('finished');
      expect(response.written).toHaveLength(2);
      expect(response.state).toBe('open');
      expect(stream.requestedEvents).toBe(1);
      expect(stream.released).toBe(true);
      expect(stream.closed).toBe(true);
    },
  );

  it('closes the stream and leaves the reply to the error filter when the headers cannot be written', async () => {
    const reply = new FakeReply(new HeaderRejectingResponse(true));
    const stream = new FakeStream();

    await expect(sendChatStream(reply, REQUEST_ID, stream, NO_USAGE)).rejects.toBe(HEADER_FAILURE);

    expect(stream.closed).toBe(true);
    expect(reply.hijacked).toBe(false);
    expect(reply.raw.state).toBe('open');
  });

  it('ends the response right after the error event and closes the stream when the provider fails after the first byte', async () => {
    const reply = new FakeReply(new FakeSocketResponse(true));
    const stream = new FakeStream(new ProviderNetworkError());

    await sendChatStream(reply, REQUEST_ID, stream, NO_USAGE);

    expect(reply.raw.written).toHaveLength(3);
    expect(reply.raw.written.at(-1)).toContain('"code":"provider_error"');
    expect(reply.raw.state).toBe('ended');
    expect(stream.closed).toBe(true);
  });

  it('cuts the connection and closes the stream when an unexpected error escapes after the first byte', async () => {
    const failure = new Error('a bug after the first byte');
    const reply = new FakeReply(new FakeSocketResponse(true));
    const stream = new FakeStream(failure);

    await expect(sendChatStream(reply, REQUEST_ID, stream, NO_USAGE)).rejects.toBe(failure);

    expect(reply.raw.written).toHaveLength(2);
    expect(reply.raw.state).toBe('destroyed');
    expect(stream.closed).toBe(true);
  });
});
