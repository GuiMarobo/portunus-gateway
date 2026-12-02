import { Injectable } from '@nestjs/common';
import { isUniqueViolation, tenants, TENANTS_NAME_UNIQUE_CONSTRAINT } from '@portunus/database';
import { DatabaseConnection } from '../../../database-connection';
import type { Tenant } from '../domain/tenant';
import { TenantNameTakenError } from '../domain/tenant-name-taken.error';
import type { TenantRepository } from '../domain/tenant.repository';

const TENANT_COLUMNS = {
  id: tenants.id,
  name: tenants.name,
  status: tenants.status,
  createdAt: tenants.createdAt,
};

@Injectable()
export class DrizzleTenantRepository implements TenantRepository {
  constructor(private readonly connection: DatabaseConnection) {}

  async create(name: string): Promise<Tenant> {
    try {
      return await this.insert(name);
    } catch (error) {
      if (isUniqueViolation(error, TENANTS_NAME_UNIQUE_CONSTRAINT)) {
        throw new TenantNameTakenError();
      }
      throw error;
    }
  }

  private async insert(name: string): Promise<Tenant> {
    const [tenant] = await this.connection.db
      .insert(tenants)
      .values({ name })
      .returning(TENANT_COLUMNS);
    if (!tenant) {
      throw new Error('tenant insert returned no row');
    }
    return tenant;
  }
}
