import { ProviderError } from './provider.error';

export class ProviderStatusError extends ProviderError {
  override readonly name = 'ProviderStatusError';
  readonly kind = 'http_status';

  constructor(
    readonly status: number,
    readonly code: string | undefined,
  ) {
    super(`provider responded with status ${String(status)}`);
  }
}
