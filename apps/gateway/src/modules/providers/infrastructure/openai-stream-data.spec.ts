import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import type { ProviderStreamEvent } from '../domain/llm-provider';
import { ProviderInvalidResponseError } from '../domain/provider-invalid-response.error';
import { openAiStreamDataFrom } from './openai-stream-data';

const MODEL = 'gpt-4o-mini-2024-07-18';
const SECRET = 'model-output-secret';

function chunkData(overrides: Record<string, unknown>): string {
  return JSON.stringify({
    id: 'chatcmpl-provider-side',
    object: 'chat.completion.chunk',
    created: 1796205600,
    model: MODEL,
    service_tier: 'default',
    system_fingerprint: 'fp_provider_side',
    usage: null,
    obfuscation: 'x7Kq2',
    ...overrides,
  });
}

function choiceData(delta: Record<string, unknown>, finishReason: string | null = null): string {
  return chunkData({
    choices: [{ index: 0, delta, logprobs: null, finish_reason: finishReason }],
  });
}

function thrownBy(data: string): unknown {
  try {
    openAiStreamDataFrom(data);
  } catch (error) {
    return error;
  }
  throw new Error('expected the data to be refused');
}

describe('openAiStreamDataFrom', () => {
  it.each<[string, string, readonly ProviderStreamEvent[]]>([
    [
      'the first OpenAI chunk, dropping the role and the extra fields',
      choiceData({ role: 'assistant', content: '', refusal: null }),
      [{ kind: 'content-delta', content: '' }],
    ],
    ['a delta with only the role', choiceData({ role: 'assistant' }), []],
    [
      'a null content next to an empty refusal and no tool calls',
      choiceData({ content: null, refusal: '', tool_calls: [] }),
      [],
    ],
    [
      'an empty delta with the finish reason',
      choiceData({}, 'stop'),
      [{ kind: 'finish', finishReason: 'stop' }],
    ],
    [
      'content and finish reason together, content first',
      choiceData({ content: 'Hello' }, 'length'),
      [
        { kind: 'content-delta', content: 'Hello' },
        { kind: 'finish', finishReason: 'length' },
      ],
    ],
    [
      'the usage chunk',
      chunkData({
        choices: [],
        usage: { prompt_tokens: 9, completion_tokens: 5, total_tokens: 14 },
      }),
      [{ kind: 'usage', usage: { promptTokens: 9, completionTokens: 5 } }],
    ],
  ])('translates %s', (_case, data, events) => {
    expect(openAiStreamDataFrom(data)).toEqual({ kind: 'chunk', model: MODEL, events });
  });

  it('recognizes the [DONE] marker', () => {
    expect(openAiStreamDataFrom('[DONE]')).toEqual({ kind: 'done' });
  });

  it.each([
    ['data that is not JSON', SECRET],
    ['tool calls', choiceData({ tool_calls: [{ index: 0, function: { name: SECRET } }] })],
    ['a refusal', choiceData({ refusal: SECRET })],
    [
      'a finish reason the gateway does not support',
      choiceData({ content: SECRET }, 'content_filter'),
    ],
    ['a content that is not text', choiceData({ content: [SECRET] })],
    [
      'more than one choice',
      chunkData({
        choices: [
          { index: 0, delta: { content: SECRET } },
          { index: 0, delta: { content: SECRET } },
        ],
      }),
    ],
    [
      'a choice other than the first',
      chunkData({ choices: [{ index: 1, delta: { content: SECRET } }] }),
    ],
    [
      'usage next to a choice',
      chunkData({
        choices: [{ index: 0, delta: { content: SECRET } }],
        usage: { prompt_tokens: 9, completion_tokens: 5 },
      }),
    ],
  ])('refuses %s as an invalid response, without its content', (_case, data) => {
    const error = thrownBy(data);

    expect(error).toBeInstanceOf(ProviderInvalidResponseError);
    expect(inspect(error)).not.toContain(SECRET);
  });
});
