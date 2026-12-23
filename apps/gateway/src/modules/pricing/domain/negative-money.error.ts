export class NegativeMoneyError extends Error {
  override readonly name = 'NegativeMoneyError';

  constructor() {
    super('an amount of money cannot be negative');
  }
}
