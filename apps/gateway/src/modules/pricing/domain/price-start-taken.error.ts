export class PriceStartTakenError extends Error {
  override readonly name = 'PriceStartTakenError';

  constructor() {
    super('the model already has a price starting at this instant');
  }
}
