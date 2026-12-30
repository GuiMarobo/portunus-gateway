import type { ChatRequest } from '../../inference/domain/chat-request';
import type { EmbeddingsRequest } from '../../inference/domain/embeddings-request';

export const FINISH_REASONS = ['stop', 'length'] as const;

export type FinishReason = (typeof FINISH_REASONS)[number];

export interface ProviderTokenUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
}

export type ProviderStreamEvent =
  | { readonly kind: 'content-delta'; readonly content: string }
  | { readonly kind: 'finish'; readonly finishReason: FinishReason }
  | { readonly kind: 'usage'; readonly usage: ProviderTokenUsage };

export interface ProviderCompletion {
  readonly content: string;
  readonly finishReason: FinishReason;
  readonly model: string;
  readonly usage: ProviderTokenUsage;
  readonly providerRequestId: string | undefined;
}

export interface ProviderChatStream {
  readonly model: string;
  readonly providerRequestId: string | undefined;
  readonly events: AsyncIterable<ProviderStreamEvent>;
}

export type EmbeddingVector = readonly number[] | string;

export interface ProviderEmbeddings {
  readonly model: string;
  readonly vectors: readonly EmbeddingVector[];
  readonly usage: { readonly promptTokens: number };
  readonly providerRequestId: string | undefined;
}

export interface ProviderCallContext {
  readonly tenantId: string;
  readonly requestId: string;
  readonly signal: AbortSignal;
}

export interface LlmProvider {
  chat(request: ChatRequest, context: ProviderCallContext): Promise<ProviderCompletion>;
  chatStream(request: ChatRequest, context: ProviderCallContext): Promise<ProviderChatStream>;
  embed(request: EmbeddingsRequest, context: ProviderCallContext): Promise<ProviderEmbeddings>;
}
