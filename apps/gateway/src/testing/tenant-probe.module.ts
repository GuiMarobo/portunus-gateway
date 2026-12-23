import { Controller, Get, Module } from '@nestjs/common';
import type { AuthenticatedTenant } from '../modules/auth/domain/authenticated-tenant';
import { CurrentTenant } from '../modules/auth/presentation/current-tenant.decorator';

export const TENANT_PROBE_PATH = '/v1/tenant-probe';

@Controller(TENANT_PROBE_PATH)
class TenantProbeController {
  @Get()
  echo(@CurrentTenant() tenant: AuthenticatedTenant): AuthenticatedTenant {
    return tenant;
  }
}

@Module({ controllers: [TenantProbeController] })
export class TenantProbeModule {}
