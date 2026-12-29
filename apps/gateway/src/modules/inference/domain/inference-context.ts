import type { AuthenticatedTenant } from '../../auth/domain/authenticated-tenant';
import type { AliasTarget } from '../../routing/domain/model-alias';
import type { ChatRequest } from './chat-request';
import type { EmbeddingsRequest } from './embeddings-request';

export type ChatInferenceRequest = ChatRequest & { readonly operation: 'chat' };

export type ChatStreamInferenceRequest = ChatRequest & { readonly operation: 'chat-stream' };

export type EmbeddingsInferenceRequest = EmbeddingsRequest & { readonly operation: 'embeddings' };

export type InferenceRequest =
  ChatInferenceRequest | ChatStreamInferenceRequest | EmbeddingsInferenceRequest;

export type InferenceOperation = InferenceRequest['operation'];

export interface InferenceInput<Request = InferenceRequest> {
  readonly tenant: AuthenticatedTenant;
  readonly requestId: string;
  readonly request: Request;
  readonly signal: AbortSignal;
}

export interface InferenceContext extends InferenceInput {
  readonly acceptedAt: Date;
  readonly target?: AliasTarget;
}
