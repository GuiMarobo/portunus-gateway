import { z } from 'zod';
import { FINISH_REASONS, type ProviderCompletion } from '../domain/llm-provider';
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

const chatCompletionSchema = z.object({
  model: z.string(),
  choices: z.tuple(
    [
      z.object({
        message: z.object({ content: z.string() }),
        finish_reason: z.enum(FINISH_REASONS),
      }),
    ],
    z.unknown(),
  ),
  usage: z.object({ prompt_tokens: tokenCount, completion_tokens: tokenCount }),
});

export function completionFromOutcome(outcome: ProviderCallOutcome): ProviderCompletion {
  switch (outcome.kind) {
    case 'timeout':
      throw new ProviderTimeoutError();
    case 'network-failure':
      throw new ProviderNetworkError();
    case 'response':
      return classifyResponse(outcome);
  }
}

function classifyResponse(outcome: ProviderResponse): ProviderCompletion {
  if (outcome.status >= FIRST_ERROR_STATUS) {
    throw new ProviderStatusError(outcome.status, errorCodeOf(outcome.body));
  }
  return completionFromResponse(outcome);
}

function errorCodeOf(body: string): string | undefined {
  const parsed = errorBodySchema.safeParse(parseJson(body));
  return parsed.success ? parsed.data.error.code : undefined;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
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
    usage: {
      promptTokens: completion.usage.prompt_tokens,
      completionTokens: completion.usage.completion_tokens,
    },
    providerRequestId: response.providerRequestId,
  };
}
