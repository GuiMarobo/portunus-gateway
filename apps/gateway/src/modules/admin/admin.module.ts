import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { GatewayConfig } from '../../gateway-config';
import { AdminCredential } from './domain/admin-credential';
import { AdminGuard } from './presentation/admin.guard';

@Module({
  providers: [
    {
      provide: AdminCredential,
      useFactory: (config: GatewayConfig) => new AdminCredential(config.ADMIN_API_KEY),
      inject: [GatewayConfig],
    },
    { provide: APP_GUARD, useClass: AdminGuard },
  ],
})
export class AdminModule {}
