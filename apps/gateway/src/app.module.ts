import { type DynamicModule, Module, type Type } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import type { DestinationStream } from 'pino';
import { DatabaseModule } from './database.module';
import type { GatewayConfig } from './gateway-config';
import { GatewayConfigModule } from './gateway-config.module';
import {
  EXIT_PROCESS,
  exitCurrentProcess,
  type ExitProcess,
  GracefulShutdown,
} from './graceful-shutdown';
import { HealthController } from './health.controller';
import { LoggingModule } from './logging.module';
import { ModelsController } from './models.controller';
import { AdminModule } from './modules/admin/admin.module';
import { AuthModule } from './modules/auth/auth.module';
import { InferenceModule } from './modules/inference/inference.module';
import { PricingModule } from './modules/pricing/pricing.module';
import { RoutingModule } from './modules/routing/routing.module';
import { TenantsModule } from './modules/tenants/tenants.module';
import type { Clock } from './shared/domain/clock';
import { SystemClock } from './shared/infrastructure/system-clock';
import { OpenAiExceptionFilter } from './openai-exception.filter';
import { RedisModule } from './redis.module';

export interface AppOptions {
  readonly additionalModules?: Type[];
  readonly exitProcess?: ExitProcess;
  readonly clock?: Clock;
}

@Module({
  controllers: [HealthController, ModelsController],
})
export class AppModule {
  static register(
    config: GatewayConfig,
    logDestination: DestinationStream,
    {
      additionalModules = [],
      exitProcess = exitCurrentProcess,
      clock = new SystemClock(),
    }: AppOptions = {},
  ): DynamicModule {
    return {
      module: AppModule,
      imports: [
        GatewayConfigModule.register(config),
        LoggingModule.register(config, logDestination),
        DatabaseModule,
        RedisModule,
        AdminModule,
        TenantsModule,
        RoutingModule,
        AuthModule.register(clock),
        InferenceModule.register(clock),
        PricingModule.register(clock),
        ...additionalModules,
      ],
      providers: [
        GracefulShutdown,
        { provide: EXIT_PROCESS, useValue: exitProcess },
        { provide: APP_FILTER, useClass: OpenAiExceptionFilter },
      ],
    };
  }
}
