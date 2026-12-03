import { z } from 'zod';
import type { ChatCompletion } from '../domain/chat-completion';

const CHAT_COMPLETION_OBJECT = 'chat.completion';
const ASSISTANT_ROLE = 'assistant';
const FINISH_REASONS = ['stop', 'length'] as const;

const nonNegativeIntegerSchema = z.number().int().nonnegative();

const choiceSchema = z.object({
  index: nonNegativeIntegerSchema,
  message: z.object({
    role: z.literal(ASSISTANT_ROLE),
    content: z.string(),
  }),
  finish_reason: z.enum(FINISH_REASONS),
});

const usageSchema = z.object({
  prompt_tokens: nonNegativeIntegerSchema,
  completion_tokens: nonNegativeIntegerSchema,
  total_tokens: nonNegativeIntegerSchema,
});

export const chatCompletionResponseSchema = z.object({
  id: z.string(),
  object: z.literal(CHAT_COMPLETION_OBJECT),
  created: nonNegativeIntegerSchema,
  model: z.string(),
  choices: z.array(choiceSchema),
  usage: usageSchema,
});

export type ChatCompletionResponse = z.infer<typeof chatCompletionResponseSchema>;

const FIRST_CHOICE_INDEX = 0;

export function toChatCompletionResponse(completion: ChatCompletion): ChatCompletionResponse {
  const { promptTokens, completionTokens, totalTokens } = completion.usage;
  return {
    id: completion.id,
    object: CHAT_COMPLETION_OBJECT,
    created: completion.created,
    model: completion.model,
    choices: [
      {
        index: FIRST_CHOICE_INDEX,
        message: completion.message,
        finish_reason: completion.finishReason,
      },
    ],
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: totalTokens,
    },
  };
}
