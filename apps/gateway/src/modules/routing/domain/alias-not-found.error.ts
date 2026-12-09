export class AliasNotFoundError extends Error {
  override readonly name = 'AliasNotFoundError';

  constructor() {
    super('model alias not found');
  }
}
