import type { ChatRequest } from '../../inference/domain/chat-request';

export interface OpenAiChatRequest {
  readonly model: string;
  readonly messages: ChatRequest['messages'];
  readonly temperature: number | undefined;
  readonly top_p: number | undefined;
  readonly max_completion_tokens: number | undefined;
  readonly stop: ChatRequest['stop'];
  readonly presence_penalty: number | undefined;
  readonly frequency_penalty: number | undefined;
  readonly user: string | undefined;
}

export function toOpenAiChatRequest(request: ChatRequest): OpenAiChatRequest {
  return {
    model: request.model,
    messages: request.messages,
    temperature: request.temperature,
    top_p: request.topP,
    max_completion_tokens: request.maxTokens,
    stop: request.stop,
    presence_penalty: request.presencePenalty,
    frequency_penalty: request.frequencyPenalty,
    user: request.user,
  };
}
