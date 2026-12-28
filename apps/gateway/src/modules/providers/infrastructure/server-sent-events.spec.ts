import { describe, expect, it } from 'vitest';
import {
  parseServerSentEvents,
  type ServerSentEvent,
  ServerSentEventTooLargeError,
} from './server-sent-events';

const ONE_MEBIBYTE = 1_048_576;
const NETWORK_CHUNK_BYTES = 65_536;

async function* bodyOf(...chunks: readonly Uint8Array[]): AsyncGenerator<Uint8Array> {
  for (const chunk of chunks) {
    yield await Promise.resolve(chunk);
  }
}

function inNetworkChunks(text: string): Uint8Array[] {
  const bytes = Buffer.from(text);
  return Array.from({ length: Math.ceil(bytes.length / NETWORK_CHUNK_BYTES) }, (_, index) =>
    bytes.subarray(index * NETWORK_CHUNK_BYTES, (index + 1) * NETWORK_CHUNK_BYTES),
  );
}

async function eventsIn(...chunks: readonly Uint8Array[]): Promise<ServerSentEvent[]> {
  const events: ServerSentEvent[] = [];
  for await (const event of parseServerSentEvents(bodyOf(...chunks))) {
    events.push(event);
  }
  return events;
}

function message(data: string): ServerSentEvent {
  return { event: 'message', data };
}

describe('parseServerSentEvents', () => {
  it.each([
    ['one event', 'data: {"a":1}\n\n', [message('{"a":1}')]],
    [
      'several events, with [DONE] as a common one',
      'data: first\n\ndata: second\n\ndata: [DONE]\n\n',
      [message('first'), message('second'), message('[DONE]')],
    ],
    ['blank lines with no pending event', '\n\ndata: only\n\n\n\n', [message('only')]],
    [
      'an event left without its blank line at the end of the body',
      'data: complete\n\ndata: incomplete\n',
      [message('complete')],
    ],
  ])('dispatches an event at each blank line: %s', async (_case, body, expected) => {
    expect(await eventsIn(Buffer.from(body))).toEqual(expected);
  });

  it.each([
    ['CRLF', 'data: first\r\n\r\ndata: second\r\n\r\n'],
    ['CR', 'data: first\r\rdata: second\r\r'],
    ['LF, CR and CRLF mixed', 'data: first\n\rdata: second\r\n\n'],
  ])('accepts lines ended by %s', async (_case, body) => {
    expect(await eventsIn(Buffer.from(body))).toEqual([message('first'), message('second')]);
  });

  it.each([
    ['joins data lines with a line feed', 'data: a\ndata: b\n\n', [message('a\nb')]],
    ['ignores comments', ': ping\ndata: a\n: ping\ndata: b\n\n', [message('a\nb')]],
    [
      'names only the event that carries the event field',
      'event: message_start\ndata: {}\n\ndata: next\n\n',
      [{ event: 'message_start', data: '{}' }, message('next')],
    ],
    [
      'drops an event without data, along with its name',
      'event: ping\n\ndata: next\n\n',
      [message('next')],
    ],
    ['reads a field without a value as empty', 'event\ndata\ndata:\n\n', [message('\n')]],
    [
      'removes a single space after the colon',
      'data:none\n\ndata:  two\n\n',
      [message('none'), message(' two')],
    ],
    ['ignores other fields', 'id: 7\nretry: 10\ndatabase: x\nunknown\ndata: a\n\n', [message('a')]],
  ])('%s', async (_case, body, expected) => {
    expect(await eventsIn(Buffer.from(body))).toEqual(expected);
  });

  describe('when the network splits the body', () => {
    const body = Buffer.from(
      ': ping\r\n\r\nevent: delta\r\ndata: é\r\ndata: 世\r\n\r\ndata: 🚀\n\ndata: [DONE]\r\r',
    );
    const expected = [
      { event: 'delta', data: 'é\n世' },
      { event: 'message', data: '🚀' },
      { event: 'message', data: '[DONE]' },
    ];

    it('yields the same events for a cut at any byte', async () => {
      for (let cut = 0; cut <= body.length; cut += 1) {
        const events = await eventsIn(body.subarray(0, cut), body.subarray(cut));
        expect(events, `cut at byte ${String(cut)}`).toEqual(expected);
      }
    });

    it('yields the same events one byte at a time', async () => {
      const bytes = Array.from(body, (byte) => Uint8Array.of(byte));
      expect(await eventsIn(...bytes)).toEqual(expected);
    });
  });

  describe('when an event is large', () => {
    it.each([
      ['in one line', 'data: ' + 'a'.repeat(1_048_570), 1_048_570],
      ['in several lines', 'event: big\ndata: a\ndata: ' + 'a'.repeat(1_048_553), 1_048_555],
      ['in multi-byte characters', 'data: ' + 'é'.repeat(524_285), 524_285],
    ])('accepts exactly 1 MiB %s and rejects one byte more', async (_case, atLimit, dataLength) => {
      const events = await eventsIn(...inNetworkChunks(atLimit + '\n\n'));

      expect(events.map((event) => event.data.length)).toEqual([dataLength]);
      await expect(eventsIn(...inNetworkChunks(atLimit + 'a\n\n'))).rejects.toThrow(
        ServerSentEventTooLargeError,
      );
    });

    it('applies the limit to each event, not to the whole body', async () => {
      const event = 'data: ' + 'a'.repeat(700_000) + '\n\n';

      expect(await eventsIn(...inNetworkChunks(event + event))).toHaveLength(2);
    });

    it('stops reading the body as soon as the limit is crossed', async () => {
      let readBytes = 0;
      let released = false;
      async function* bodyWithoutLineEnd(): AsyncGenerator<Uint8Array> {
        try {
          while (readBytes < 4 * ONE_MEBIBYTE) {
            readBytes += NETWORK_CHUNK_BYTES;
            yield await Promise.resolve(Buffer.alloc(NETWORK_CHUNK_BYTES, 'a'));
          }
        } finally {
          released = true;
        }
      }

      await expect(parseServerSentEvents(bodyWithoutLineEnd()).next()).rejects.toThrow(
        ServerSentEventTooLargeError,
      );
      expect(readBytes).toBe(ONE_MEBIBYTE + NETWORK_CHUNK_BYTES);
      expect(released).toBe(true);
    });
  });
});
