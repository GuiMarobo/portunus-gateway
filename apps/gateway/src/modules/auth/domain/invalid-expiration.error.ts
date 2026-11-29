export class InvalidExpirationError extends Error {
  override readonly name = 'InvalidExpirationError';

  constructor() {
    super('api key expiration must be in the future');
  }
}
