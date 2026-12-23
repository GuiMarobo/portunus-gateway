export class UnconfiguredProviderError extends Error {
  override readonly name = 'UnconfiguredProviderError';

  constructor(readonly targetIndex: number) {
    super(`target ${String(targetIndex)} names a provider that is not configured on this instance`);
  }
}
