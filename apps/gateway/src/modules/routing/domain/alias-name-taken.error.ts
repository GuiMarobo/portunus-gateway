export class AliasNameTakenError extends Error {
  override readonly name = 'AliasNameTakenError';

  constructor() {
    super('model alias name is already taken');
  }
}
