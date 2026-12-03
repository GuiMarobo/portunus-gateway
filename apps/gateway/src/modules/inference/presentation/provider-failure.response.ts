import { type OpenAiError, openAiErrors } from '@portunus/common';
import { ProviderTimeoutError } from '../../providers/domain/provider-timeout.error';
import type { ProviderError } from '../../providers/domain/provider.error';

export function toProviderFailureError(failure: ProviderError): OpenAiError {
  return failure instanceof ProviderTimeoutError
    ? openAiErrors.providerTimeout({ cause: failure })
    : openAiErrors.providerError({ cause: failure });
}
