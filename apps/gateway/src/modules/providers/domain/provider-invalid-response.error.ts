import { ProviderError } from './provider.error';

export class ProviderInvalidResponseError extends ProviderError {
  override readonly name = 'ProviderInvalidResponseError';
  readonly kind = 'invalid_response';

  constructor() {
    super('provider response is not a valid chat completion');
  }
}
