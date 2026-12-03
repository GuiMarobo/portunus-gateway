import { ProviderError } from './provider.error';

export class ProviderTimeoutError extends ProviderError {
  override readonly name = 'ProviderTimeoutError';
  readonly kind = 'timeout';

  constructor() {
    super('provider did not respond in time');
  }
}
