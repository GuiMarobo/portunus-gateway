import { describe, expect, it } from 'vitest';
import type { ProviderTokenUsage } from '../../providers/domain/llm-provider';
import { ProviderNetworkError } from '../../providers/domain/provider-network.error';
import { ProviderTimeoutError } from '../../providers/domain/provider-timeout.error';
import type { ProviderError } from '../../providers/domain/provider.error';
import type { ChatStream, ChatStreamEvent } from '../domain/chat-stream';
import { type ChunkFormat, toServerSentEvents } from './chat-completion-chunk.response';

const PROVIDER_USAGE: ProviderTokenUsage = { promptTokens: 12, completionTokens: 5 };

async function* helloEvents(
  usage: ProviderTokenUsage | undefined,
): AsyncGenerator<ChatStreamEvent, void, undefined> {
  yield await Promise.resolve({ kind: 'content-delta', content: 'Hel' });
  yield { kind: 'content-delta', content: 'lo\n\n!' };
  yield { kind: 'end', finishReason: 'length', usage };
}

function helloStream(usage: ProviderTokenUsage | undefined): ChatStream {
  return {
    id: 'chatcmpl-0123456789ABCDEFGHIJKLMN',
    created: 1796205600,
    model: 'mock-small',
    provider: 'mock',
    events: helloEvents(usage),
    close: () => undefined,
  };
}

async function* failingAfterTheFirstDelta(
  failure: ProviderError,
): AsyncGenerator<ChatStreamEvent, void, undefined> {
  yield await Promise.resolve({ kind: 'content-delta', content: 'Hel' });
  throw failure;
}

function streamFailingWith(failure: ProviderError): ChatStream {
  return { ...helloStream(undefined), events: failingAfterTheFirstDelta(failure) };
}

async function writtenEvents(stream: ChatStream, format: ChunkFormat): Promise<string[]> {
  const written: string[] = [];
  for await (const event of toServerSentEvents(stream, format)) {
    written.push(event);
  }
  return written;
}

function chunkEvent(choices: string, usage = ''): string {
  return `data: {"id":"chatcmpl-0123456789ABCDEFGHIJKLMN","object":"chat.completion.chunk","created":1796205600,"model":"mock-small","choices":[${choices}]${usage}}\n\n`;
}

const ROLE_CHOICE = '{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}';
const FIRST_DELTA_CHOICE = '{"index":0,"delta":{"content":"Hel"},"finish_reason":null}';
const SECOND_DELTA_CHOICE = '{"index":0,"delta":{"content":"lo\\n\\n!"},"finish_reason":null}';
const FINISH_CHOICE = '{"index":0,"delta":{},"finish_reason":"length"}';
const NULL_USAGE = ',"usage":null';
const DONE = 'data: [DONE]\n\n';

describe('toServerSentEvents', () => {
  it('writes the role chunk, one chunk per delta, the finish chunk and [DONE], without usage, when usage was not asked for', async () => {
    expect(await writtenEvents(helloStream(PROVIDER_USAGE), { includeUsage: false })).toEqual([
      chunkEvent(ROLE_CHOICE),
      chunkEvent(FIRST_DELTA_CHOICE),
      chunkEvent(SECOND_DELTA_CHOICE),
      chunkEvent(FINISH_CHOICE),
      DONE,
    ]);
  });

  it.each([
    [
      'reported by the provider, adds a usage chunk with the summed total before [DONE]',
      PROVIDER_USAGE,
      [chunkEvent('', ',"usage":{"prompt_tokens":12,"completion_tokens":5,"total_tokens":17}')],
    ],
    ['missing from the provider, adds no usage chunk', undefined, []],
  ])(
    'with include_usage, marks every choice chunk with usage null and, with usage %s',
    async (_description, usage, usageChunks) => {
      expect(await writtenEvents(helloStream(usage), { includeUsage: true })).toEqual([
        chunkEvent(ROLE_CHOICE, NULL_USAGE),
        chunkEvent(FIRST_DELTA_CHOICE, NULL_USAGE),
        chunkEvent(SECOND_DELTA_CHOICE, NULL_USAGE),
        chunkEvent(FINISH_CHOICE, NULL_USAGE),
        ...usageChunks,
        DONE,
      ]);
    },
  );

  it.each([
    [
      'provider_error after a failure of the provider',
      new ProviderNetworkError(),
      'data: {"error":{"message":"The model provider failed to process your request.","type":"api_error","param":null,"code":"provider_error"}}\n\n',
    ],
    [
      'provider_timeout after a timeout of the provider',
      new ProviderTimeoutError(),
      'data: {"error":{"message":"The model provider did not respond in time. Please retry your request.","type":"api_error","param":null,"code":"provider_timeout"}}\n\n',
    ],
  ])(
    'ends a stream that fails after the first byte with one OpenAI error event %s, without [DONE]',
    async (_description, failure, errorEvent) => {
      expect(await writtenEvents(streamFailingWith(failure), { includeUsage: false })).toEqual([
        chunkEvent(ROLE_CHOICE),
        chunkEvent(FIRST_DELTA_CHOICE),
        errorEvent,
      ]);
    },
  );
});
