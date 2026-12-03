import { ProviderError } from './provider.error';

export class ProviderTimeoutError extends ProviderError {
  override readonly name = 'ProviderTimeoutError';

  constructor() {
    super('provider did not respond in time');
  }
}
