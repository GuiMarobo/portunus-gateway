import { describe, expect, it } from 'vitest';
import type { ChatStream, ChatStreamEvent } from '../domain/chat-stream';
import { toServerSentEvents } from './chat-completion-chunk.response';

async function* helloEvents(): AsyncGenerator<ChatStreamEvent, void, undefined> {
  yield await Promise.resolve({ kind: 'content-delta', content: 'Hel' });
  yield { kind: 'content-delta', content: 'lo\n\n!' };
  yield {
    kind: 'end',
    finishReason: 'length',
    usage: { promptTokens: 12, completionTokens: 5 },
  };
}

const STREAM: ChatStream = {
  id: 'chatcmpl-0123456789ABCDEFGHIJKLMN',
  created: 1796205600,
  model: 'mock-small',
  provider: 'mock',
  events: helloEvents(),
  close: () => undefined,
};

function chunkEvent(choice: string): string {
  return `data: {"id":"chatcmpl-0123456789ABCDEFGHIJKLMN","object":"chat.completion.chunk","created":1796205600,"model":"mock-small","choices":[${choice}]}\n\n`;
}

describe('toServerSentEvents', () => {
  it('writes the role chunk, one chunk per delta, the finish chunk and [DONE], without usage', async () => {
    const written: string[] = [];
    for await (const event of toServerSentEvents(STREAM)) {
      written.push(event);
    }

    expect(written).toEqual([
      chunkEvent('{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}'),
      chunkEvent('{"index":0,"delta":{"content":"Hel"},"finish_reason":null}'),
      chunkEvent('{"index":0,"delta":{"content":"lo\\n\\n!"},"finish_reason":null}'),
      chunkEvent('{"index":0,"delta":{},"finish_reason":"length"}'),
      'data: [DONE]\n\n',
    ]);
  });
});
