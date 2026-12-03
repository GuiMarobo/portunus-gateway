import type { ChatRequest } from '../../inference/domain/chat-request';

export const LLM_PROVIDER = Symbol('LlmProvider');

export const FINISH_REASONS = ['stop', 'length'] as const;

export type FinishReason = (typeof FINISH_REASONS)[number];

export interface ProviderTokenUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
}

export interface ProviderCompletion {
  readonly content: string;
  readonly finishReason: FinishReason;
  readonly model: string;
  readonly usage: ProviderTokenUsage;
  readonly providerRequestId: string | undefined;
}

export interface ProviderCallContext {
  readonly tenantId: string;
  readonly requestId: string;
  readonly signal: AbortSignal;
}

export interface LlmProvider {
  chat(request: ChatRequest, context: ProviderCallContext): Promise<ProviderCompletion>;
}
