import { z } from 'zod';
import { withOpenAiCode } from '../../../zod-validation.pipe';
import type { ChatMessage, ChatRequest } from '../domain/chat-request';

const MESSAGE_ROLES = ['system', 'developer', 'user', 'assistant'] as const;
const MIN_TEMPERATURE = 0;
const MAX_TEMPERATURE = 2;
const MIN_TOP_P = 0;
const MAX_TOP_P = 1;
const MIN_PENALTY = -2;
const MAX_PENALTY = 2;
const MIN_STOP_SEQUENCES = 1;
const MAX_STOP_SEQUENCES = 4;
const STREAMING_UNSUPPORTED_MESSAGE = 'Streaming is not supported yet. Set stream to false.';
const BOTH_TOKEN_LIMITS_MESSAGE =
  'Send either max_tokens or max_completion_tokens, not both. Use max_completion_tokens.';

const streamSchema = z.boolean().refine((stream) => !stream, {
  message: STREAMING_UNSUPPORTED_MESSAGE,
  params: withOpenAiCode('unsupported_parameter'),
});

const penaltySchema = z.number().min(MIN_PENALTY).max(MAX_PENALTY);

const outputTokenLimitSchema = z.number().int().positive();

const stopSchema = z.union([
  z.string(),
  z.array(z.string()).min(MIN_STOP_SEQUENCES).max(MAX_STOP_SEQUENCES),
]);

const messageSchema = z.strictObject({
  role: z.enum(MESSAGE_ROLES),
  content: z.string(),
  name: z.string().nullish(),
});

export const chatCompletionRequestSchema = z
  .strictObject({
    model: z.string().nonempty(),
    messages: z.array(messageSchema).nonempty(),
    stream: streamSchema.nullish(),
    temperature: z.number().min(MIN_TEMPERATURE).max(MAX_TEMPERATURE).nullish(),
    top_p: z.number().min(MIN_TOP_P).max(MAX_TOP_P).nullish(),
    max_tokens: outputTokenLimitSchema.nullish(),
    max_completion_tokens: outputTokenLimitSchema.nullish(),
    stop: stopSchema.nullish(),
    presence_penalty: penaltySchema.nullish(),
    frequency_penalty: penaltySchema.nullish(),
    user: z.string().nullish(),
  })
  .refine((body) => !(isSent(body.max_tokens) && isSent(body.max_completion_tokens)), {
    message: BOTH_TOKEN_LIMITS_MESSAGE,
    path: ['max_tokens'],
    params: withOpenAiCode('invalid_value'),
  });

function isSent<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined;
}

export type ChatCompletionRequest = z.infer<typeof chatCompletionRequestSchema>;

type ChatCompletionMessage = ChatCompletionRequest['messages'][number];

export function toChatRequest(body: ChatCompletionRequest): ChatRequest {
  return {
    model: body.model,
    messages: body.messages.map(toChatMessage),
    temperature: body.temperature ?? undefined,
    topP: body.top_p ?? undefined,
    maxTokens: body.max_completion_tokens ?? body.max_tokens ?? undefined,
    stop: body.stop ?? undefined,
    presencePenalty: body.presence_penalty ?? undefined,
    frequencyPenalty: body.frequency_penalty ?? undefined,
    user: body.user ?? undefined,
  };
}

function toChatMessage({ role, content, name }: ChatCompletionMessage): ChatMessage {
  return { role, content, name: name ?? undefined };
}
