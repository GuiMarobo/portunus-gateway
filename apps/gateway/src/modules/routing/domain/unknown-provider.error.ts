export class UnknownProviderError extends Error {
  override readonly name = 'UnknownProviderError';

  constructor(readonly targetIndex: number) {
    super(`target ${String(targetIndex)} names a provider that is not in the catalog`);
  }
}
