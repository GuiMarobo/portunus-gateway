import type { Tenant, TenantStatus } from '../domain/tenant';

export interface TenantResponse {
  readonly id: string;
  readonly name: string;
  readonly status: TenantStatus;
  readonly created_at: string;
}

export function toTenantResponse(tenant: Tenant): TenantResponse {
  return {
    id: tenant.id,
    name: tenant.name,
    status: tenant.status,
    created_at: tenant.createdAt.toISOString(),
  };
}
