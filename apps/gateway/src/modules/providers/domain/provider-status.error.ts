import { ProviderError } from './provider.error';

export class ProviderStatusError extends ProviderError {
  override readonly name = 'ProviderStatusError';

  constructor(
    readonly status: number,
    readonly code: string | undefined,
  ) {
    super(`provider responded with status ${String(status)}`);
  }
}
