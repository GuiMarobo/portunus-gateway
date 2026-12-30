import { z } from 'zod';
import type { EmbeddingEncodingFormat } from '../../inference/domain/embeddings-request';
import {
  FINISH_REASONS,
  type ProviderCompletion,
  type ProviderEmbeddings,
  type ProviderTokenUsage,
} from '../domain/llm-provider';
import { ProviderNetworkError } from '../domain/provider-network.error';
import { ProviderInvalidResponseError } from '../domain/provider-invalid-response.error';
import { ProviderStatusError } from '../domain/provider-status.error';
import { ProviderTimeoutError } from '../domain/provider-timeout.error';

export type ProviderCallOutcome =
  | {
      readonly kind: 'response';
      readonly status: number;
      readonly body: string;
      readonly providerRequestId: string | undefined;
    }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'network-failure' };

type ProviderResponse = Extract<ProviderCallOutcome, { kind: 'response' }>;

export const FIRST_ERROR_STATUS = 400;

const errorBodySchema = z.object({ error: z.object({ code: z.string() }) });

const tokenCount = z.number().int().nonnegative();

export const finishReasonSchema = z.enum(FINISH_REASONS);

export const tokenUsageSchema = z.object({
  prompt_tokens: tokenCount,
  completion_tokens: tokenCount,
});

const chatCompletionSchema = z.object({
  model: z.string(),
  choices: z.tuple(
    [
      z.object({
        message: z.object({ content: z.string() }),
        finish_reason: finishReasonSchema,
      }),
    ],
    z.unknown(),
  ),
  usage: tokenUsageSchema,
});

const embeddingListSchema = z.object({
  model: z.string(),
  data: z.array(
    z.object({
      index: z.number().int().nonnegative(),
      embedding: z.union([z.array(z.number()), z.string()]),
    }),
  ),
  usage: z.object({ prompt_tokens: tokenCount }),
});

export function completionFromOutcome(outcome: ProviderCallOutcome): ProviderCompletion {
  return completionFromResponse(successfulResponseOf(outcome));
}

export function embeddingsFromOutcome(
  outcome: ProviderCallOutcome,
  inputCount: number,
  encodingFormat: EmbeddingEncodingFormat,
): ProviderEmbeddings {
  return embeddingsFromResponse(successfulResponseOf(outcome), inputCount, encodingFormat);
}

function successfulResponseOf(outcome: ProviderCallOutcome): ProviderResponse {
  switch (outcome.kind) {
    case 'timeout':
      throw new ProviderTimeoutError();
    case 'network-failure':
      throw new ProviderNetworkError();
    case 'response':
      if (outcome.status >= FIRST_ERROR_STATUS) {
        throw new ProviderStatusError(outcome.status, errorCodeOf(outcome.body));
      }
      return outcome;
  }
}

export function errorCodeOf(body: string): string | undefined {
  const parsed = errorBodySchema.safeParse(parseJson(body));
  return parsed.success ? parsed.data.error.code : undefined;
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function tokenUsageFrom(usage: z.infer<typeof tokenUsageSchema>): ProviderTokenUsage {
  return { promptTokens: usage.prompt_tokens, completionTokens: usage.completion_tokens };
}

function completionFromResponse(response: ProviderResponse): ProviderCompletion {
  const parsed = chatCompletionSchema.safeParse(parseJson(response.body));
  if (!parsed.success) {
    throw new ProviderInvalidResponseError();
  }
  const completion = parsed.data;
  const [choice] = completion.choices;
  return {
    content: choice.message.content,
    finishReason: choice.finish_reason,
    model: completion.model,
    usage: tokenUsageFrom(completion.usage),
    providerRequestId: response.providerRequestId,
  };
}

function embeddingsFromResponse(
  response: ProviderResponse,
  inputCount: number,
  encodingFormat: EmbeddingEncodingFormat,
): ProviderEmbeddings {
  const parsed = embeddingListSchema.safeParse(parseJson(response.body));
  if (
    !parsed.success ||
    !hasOneEntryPerInputInOrder(parsed.data.data, inputCount) ||
    !parsed.data.data.every((entry) => isEncodedAs(entry.embedding, encodingFormat))
  ) {
    throw new ProviderInvalidResponseError();
  }
  const list = parsed.data;
  return {
    model: list.model,
    vectors: list.data.map((entry) => entry.embedding),
    usage: { promptTokens: list.usage.prompt_tokens },
    providerRequestId: response.providerRequestId,
  };
}

function hasOneEntryPerInputInOrder(
  entries: readonly { readonly index: number }[],
  inputCount: number,
): boolean {
  return (
    entries.length === inputCount && entries.every((entry, position) => entry.index === position)
  );
}

function isEncodedAs(
  embedding: readonly number[] | string,
  encodingFormat: EmbeddingEncodingFormat,
): boolean {
  return encodingFormat === 'base64' ? typeof embedding === 'string' : Array.isArray(embedding);
}
