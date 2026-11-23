import { Module } from '@nestjs/common';
import { CreateTenantUseCase } from './application/create-tenant.use-case';
import { TENANT_REPOSITORY, type TenantRepository } from './domain/tenant.repository';
import { DrizzleTenantRepository } from './infrastructure/drizzle-tenant.repository';
import { TenantsController } from './presentation/tenants.controller';

@Module({
  controllers: [TenantsController],
  providers: [
    { provide: TENANT_REPOSITORY, useClass: DrizzleTenantRepository },
    {
      provide: CreateTenantUseCase,
      useFactory: (repository: TenantRepository) => new CreateTenantUseCase(repository),
      inject: [TENANT_REPOSITORY],
    },
  ],
})
export class TenantsModule {}
