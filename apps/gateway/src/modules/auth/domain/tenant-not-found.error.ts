export class TenantNotFoundError extends Error {
  override readonly name = 'TenantNotFoundError';

  constructor() {
    super('tenant not found');
  }
}
