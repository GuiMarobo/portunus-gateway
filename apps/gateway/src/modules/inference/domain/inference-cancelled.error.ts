export class InferenceCancelledError extends Error {
  override readonly name = 'InferenceCancelledError';

  constructor() {
    super('inference cancelled by the caller');
  }
}
