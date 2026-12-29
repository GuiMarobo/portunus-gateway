import { type EventEmitter, once } from 'node:events';
import type { OutgoingHttpHeaders } from 'node:http';
import { HttpStatus } from '@nestjs/common';
import { REQUEST_ID_HEADER } from '../../../request-id';
import type { ChatStream } from '../domain/chat-stream';
import { type ChunkFormat, toServerSentEvents } from './chat-completion-chunk.response';
import { GATEWAY_PROVIDER_HEADER } from './inference-http';

const EVENT_STREAM_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache',
  'x-accel-buffering': 'no',
} as const;

export interface EventStreamResponse extends EventEmitter {
  writeHead(status: number, headers: OutgoingHttpHeaders): unknown;
  write(event: string): boolean;
  end(): unknown;
  destroy(): unknown;
}

export interface HijackableReply {
  readonly raw: EventStreamResponse;
  hijack(): unknown;
}

export async function sendChatStream(
  reply: HijackableReply,
  requestId: string,
  stream: ChatStream,
  format: ChunkFormat,
): Promise<void> {
  try {
    reply.raw.writeHead(HttpStatus.OK, {
      ...EVENT_STREAM_HEADERS,
      [REQUEST_ID_HEADER]: requestId,
      [GATEWAY_PROVIDER_HEADER]: stream.provider,
    });
    reply.hijack();
    await writeToTheEnd(reply.raw, toServerSentEvents(stream, format));
  } finally {
    stream.close();
  }
}

async function writeToTheEnd(
  response: EventStreamResponse,
  events: AsyncIterable<string>,
): Promise<void> {
  try {
    for await (const event of events) {
      if (!response.write(event)) {
        await once(response, 'drain');
      }
    }
    response.end();
  } catch (error) {
    response.destroy();
    throw error;
  }
}
