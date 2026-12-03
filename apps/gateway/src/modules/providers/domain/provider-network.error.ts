import { ProviderError } from './provider.error';

export class ProviderNetworkError extends ProviderError {
  override readonly name = 'ProviderNetworkError';

  constructor() {
    super('provider could not be reached');
  }
}
