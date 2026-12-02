export class TenantNameTakenError extends Error {
  override readonly name = 'TenantNameTakenError';

  constructor() {
    super('tenant name is already taken');
  }
}
