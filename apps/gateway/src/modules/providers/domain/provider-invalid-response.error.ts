import { ProviderError } from './provider.error';

export class ProviderInvalidResponseError extends ProviderError {
  override readonly name = 'ProviderInvalidResponseError';

  constructor() {
    super('provider response is not a valid chat completion');
  }
}
