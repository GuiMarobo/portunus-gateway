import { z } from 'zod';
import { withOpenAiCode } from '../../../zod-validation.pipe';
import type { ChatRequest } from '../domain/chat-request';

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

const streamSchema = z.boolean().refine((stream) => !stream, {
  message: STREAMING_UNSUPPORTED_MESSAGE,
  params: withOpenAiCode('unsupported_parameter'),
});

const penaltySchema = z.number().min(MIN_PENALTY).max(MAX_PENALTY);

const stopSchema = z.union([
  z.string(),
  z.array(z.string()).min(MIN_STOP_SEQUENCES).max(MAX_STOP_SEQUENCES),
]);

const messageSchema = z.strictObject({
  role: z.enum(MESSAGE_ROLES),
  content: z.string(),
  name: z.string().optional(),
});

export const chatCompletionRequestSchema = z.strictObject({
  model: z.string().nonempty(),
  messages: z.array(messageSchema).nonempty(),
  stream: streamSchema.optional(),
  temperature: z.number().min(MIN_TEMPERATURE).max(MAX_TEMPERATURE).optional(),
  top_p: z.number().min(MIN_TOP_P).max(MAX_TOP_P).optional(),
  max_tokens: z.number().int().positive().optional(),
  stop: stopSchema.optional(),
  presence_penalty: penaltySchema.optional(),
  frequency_penalty: penaltySchema.optional(),
  user: z.string().optional(),
});

export type ChatCompletionRequest = z.infer<typeof chatCompletionRequestSchema>;

export function toChatRequest(body: ChatCompletionRequest): ChatRequest {
  return {
    model: body.model,
    messages: body.messages,
    temperature: body.temperature,
    topP: body.top_p,
    maxTokens: body.max_tokens,
    stop: body.stop,
    presencePenalty: body.presence_penalty,
    frequencyPenalty: body.frequency_penalty,
    user: body.user,
  };
}
