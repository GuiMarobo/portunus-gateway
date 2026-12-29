import { openAiErrors } from '@portunus/common';
import type { Money } from '../../pricing/domain/money';
import { ProviderNotConfiguredError } from '../../providers/domain/provider-not-configured.error';
import { ProviderError } from '../../providers/domain/provider.error';
import { AliasNotFoundError } from '../../routing/domain/alias-not-found.error';
import { toProviderFailureError } from './provider-failure.response';

export const GATEWAY_PROVIDER_HEADER = 'x-gateway-provider';
const GATEWAY_COST_HEADER = 'x-gateway-cost-usd';

export interface HeaderWriter {
  header(name: string, value: string): unknown;
}

export interface ServedBy {
  readonly provider: string;
  readonly cost: Money | undefined;
}

export function writeGatewayHeaders(reply: HeaderWriter, { provider, cost }: ServedBy): void {
  reply.header(GATEWAY_PROVIDER_HEADER, provider);
  if (cost !== undefined) {
    reply.header(GATEWAY_COST_HEADER, cost.toDollars());
  }
}

export function toInferenceHttpError(error: unknown, requestedModel: string): unknown {
  if (error instanceof AliasNotFoundError) {
    return openAiErrors.modelNotFound(requestedModel);
  }
  if (error instanceof ProviderNotConfiguredError) {
    return openAiErrors.providerError({ cause: error });
  }
  if (error instanceof ProviderError) {
    return toProviderFailureError(error);
  }
  return error;
}
