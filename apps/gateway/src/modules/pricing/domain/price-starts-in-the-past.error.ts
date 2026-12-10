export class PriceStartsInThePastError extends Error {
  override readonly name = 'PriceStartsInThePastError';

  constructor() {
    super('a price must not start before now');
  }
}
