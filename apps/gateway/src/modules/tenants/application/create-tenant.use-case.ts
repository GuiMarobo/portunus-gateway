import type { Tenant } from '../domain/tenant';
import type { TenantRepository } from '../domain/tenant.repository';

export class CreateTenantUseCase {
  constructor(private readonly tenants: TenantRepository) {}

  execute(name: string): Promise<Tenant> {
    return this.tenants.create(name);
  }
}
