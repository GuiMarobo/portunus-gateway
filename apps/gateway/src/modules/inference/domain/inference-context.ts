import type { AuthenticatedTenant } from '../../auth/domain/authenticated-tenant';
import type { ChatRequest } from './chat-request';

export interface InferenceContext {
  readonly tenant: AuthenticatedTenant;
  readonly requestId: string;
  readonly request: ChatRequest;
  readonly signal: AbortSignal;
}
