import type { AuthenticatedTenant } from '../../auth/domain/authenticated-tenant';
import type { AliasTarget } from '../../routing/domain/model-alias';
import type { ChatRequest } from './chat-request';

export interface InferenceInput {
  readonly tenant: AuthenticatedTenant;
  readonly requestId: string;
  readonly request: ChatRequest;
  readonly signal: AbortSignal;
}

export interface InferenceContext extends InferenceInput {
  readonly acceptedAt: Date;
  readonly target?: AliasTarget;
}
