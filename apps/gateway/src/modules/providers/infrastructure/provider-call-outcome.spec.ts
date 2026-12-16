import { describe, expect, it } from 'vitest';
import { ProviderNetworkError } from '../domain/provider-network.error';
import { ProviderInvalidResponseError } from '../domain/provider-invalid-response.error';
import { ProviderStatusError } from '../domain/provider-status.error';
import { ProviderTimeoutError } from '../domain/provider-timeout.error';
import type { EmbeddingEncodingFormat } from '../../inference/domain/embeddings-request';
import {
  completionFromOutcome,
  embeddingsFromOutcome,
  type ProviderCallOutcome,
} from './provider-call-outcome';

const OK = 200;

function errorBody(code: string | null): string {
  return JSON.stringify({
    error: { message: 'echo of the prompt: secret', type: 'server_error', param: null, code },
  });
}

function thrownBy(outcome: ProviderCallOutcome): unknown {
  try {
    completionFromOutcome(outcome);
  } catch (error) {
    return error;
  }
  throw new Error('expected the outcome to be classified as an error');
}

function chatCompletionBody(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    id: 'chatcmpl-provider-side',
    object: 'chat.completion',
    created: 1796205600,
    model: 'gpt-4o-mini-2024-07-18',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content: 'Hello from the provider' },
        finish_reason: 'length',
      },
    ],
    usage: { prompt_tokens: 9, completion_tokens: 5, total_tokens: 14 },
    ...overrides,
  });
}

describe('completionFromOutcome', () => {
  it.each([
    ['with the provider request id', 'req_0123456789abcdef0123456789abcdef'],
    ['without a provider request id', undefined],
  ])('translates a successful chat completion %s', (_case, providerRequestId) => {
    const completion = completionFromOutcome({
      kind: 'response',
      status: OK,
      body: chatCompletionBody(),
      providerRequestId,
    });

    expect(completion).toEqual({
      content: 'Hello from the provider',
      finishReason: 'length',
      model: 'gpt-4o-mini-2024-07-18',
      usage: { promptTokens: 9, completionTokens: 5 },
      providerRequestId,
    });
  });

  it.each([
    ['400 without a JSON body', 400, 'Bad Request', undefined],
    ['429 with a code', 429, errorBody('rate_limit_exceeded'), 'rate_limit_exceeded'],
    ['500 with a null code', 500, errorBody(null), undefined],
  ])(
    'classifies status %s as a status error carrying only the error code',
    (_case, status, body, code) => {
      const error = thrownBy({ kind: 'response', status, body, providerRequestId: undefined });

      expect(error).toBeInstanceOf(ProviderStatusError);
      expect(error).toMatchObject({ status, code });
      expect(error).toHaveProperty('message', `provider responded with status ${String(status)}`);
    },
  );

  it.each([
    ['a body that is not JSON', 'upstream is warming up'],
    ['no choices', chatCompletionBody({ choices: [] })],
    [
      'a null message content',
      chatCompletionBody({
        choices: [{ message: { role: 'assistant', content: null }, finish_reason: 'stop' }],
      }),
    ],
    [
      'a finish reason the gateway does not support',
      chatCompletionBody({
        choices: [{ message: { role: 'assistant', content: 'Hi' }, finish_reason: 'tool_calls' }],
      }),
    ],
    ['no usage', chatCompletionBody({ usage: undefined })],
  ])('classifies a successful status with %s as an invalid response', (_case, body) => {
    const error = thrownBy({ kind: 'response', status: OK, body, providerRequestId: undefined });

    expect(error).toBeInstanceOf(ProviderInvalidResponseError);
  });

  it.each([
    ['an abort by the provider timeout', { kind: 'timeout' }, ProviderTimeoutError],
    ['a connection that failed', { kind: 'network-failure' }, ProviderNetworkError],
  ] as const)('classifies %s', (_case, outcome, expectedError) => {
    expect(thrownBy(outcome)).toBeInstanceOf(expectedError);
  });
});

function embeddingListBody(
  data: readonly object[],
  overrides: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    object: 'list',
    data,
    model: 'text-embedding-3-small',
    usage: { prompt_tokens: 6, total_tokens: 6 },
    ...overrides,
  });
}

function embeddingEntry(index: number, embedding: readonly number[] | string): object {
  return { object: 'embedding', index, embedding };
}

const TWO_INPUTS = 2;

function embeddingsThrownBy(
  body: string,
  encodingFormat: EmbeddingEncodingFormat = 'float',
): unknown {
  try {
    embeddingsFromOutcome(
      { kind: 'response', status: OK, body, providerRequestId: undefined },
      TWO_INPUTS,
      encodingFormat,
    );
  } catch (error) {
    return error;
  }
  throw new Error('expected the embeddings response to be classified as an error');
}

describe('embeddingsFromOutcome', () => {
  it.each<[string, EmbeddingEncodingFormat, readonly (readonly number[] | string)[]]>([
    [
      'float vectors',
      'float',
      [
        [0.25, -0.5],
        [1, 0],
      ],
    ],
    ['base64 vectors, left undecoded', 'base64', ['AACAPgAAAL8=', 'AACAPwAAAAA=']],
  ])('translates one entry per input with %s as they came', (_case, encodingFormat, vectors) => {
    const embeddings = embeddingsFromOutcome(
      {
        kind: 'response',
        status: OK,
        body: embeddingListBody(vectors.map((vector, index) => embeddingEntry(index, vector))),
        providerRequestId: 'req_0123456789abcdef0123456789abcdef',
      },
      TWO_INPUTS,
      encodingFormat,
    );

    expect(embeddings).toEqual({
      model: 'text-embedding-3-small',
      vectors,
      usage: { promptTokens: 6 },
      providerRequestId: 'req_0123456789abcdef0123456789abcdef',
    });
  });

  it.each([
    ['fewer entries than inputs', embeddingListBody([embeddingEntry(0, [0.25])])],
    [
      'more entries than inputs',
      embeddingListBody([
        embeddingEntry(0, [0.25]),
        embeddingEntry(1, [0.5]),
        embeddingEntry(2, [1]),
      ]),
    ],
    [
      'indices out of order',
      embeddingListBody([embeddingEntry(1, [0.5]), embeddingEntry(0, [0.25])]),
    ],
    [
      'no usage',
      embeddingListBody([embeddingEntry(0, [0.25]), embeddingEntry(1, [0.5])], {
        usage: undefined,
      }),
    ],
  ])('classifies a successful status with %s as an invalid response', (_case, body) => {
    expect(embeddingsThrownBy(body)).toBeInstanceOf(ProviderInvalidResponseError);
  });

  it.each<[string, EmbeddingEncodingFormat, readonly (readonly number[] | string)[]]>([
    ['base64 text when float was asked', 'float', ['AACAPgAAAL8=', 'AACAPwAAAAA=']],
    [
      'float vectors when base64 was asked',
      'base64',
      [
        [0.25, -0.5],
        [1, 0],
      ],
    ],
  ])('classifies vectors sent as %s as an invalid response', (_case, encodingFormat, vectors) => {
    const body = embeddingListBody(vectors.map((vector, index) => embeddingEntry(index, vector)));

    expect(embeddingsThrownBy(body, encodingFormat)).toBeInstanceOf(ProviderInvalidResponseError);
  });
});
