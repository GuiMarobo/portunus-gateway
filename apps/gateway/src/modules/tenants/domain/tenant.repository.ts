import type { Tenant } from './tenant';

export const TENANT_REPOSITORY = Symbol('TenantRepository');

export interface TenantRepository {
  create(name: string): Promise<Tenant>;
}
