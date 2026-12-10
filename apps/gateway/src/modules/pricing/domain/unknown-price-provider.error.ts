export class UnknownPriceProviderError extends Error {
  override readonly name = 'UnknownPriceProviderError';

  constructor() {
    super('price names a provider that is not in the catalog');
  }
}
