export class ProviderNotConfiguredError extends Error {
  override readonly name = 'ProviderNotConfiguredError';

  constructor(readonly provider: string) {
    super(`provider ${provider} is not configured on this instance`);
  }
}
