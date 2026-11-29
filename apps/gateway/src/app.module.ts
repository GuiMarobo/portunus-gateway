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
import { AdminModule } from './modules/admin/admin.module';
import { AuthModule } from './modules/auth/auth.module';
import { TenantsModule } from './modules/tenants/tenants.module';
import { OpenAiExceptionFilter } from './openai-exception.filter';

@Module({
  controllers: [HealthController],
})
export class AppModule {
  static register(
    config: GatewayConfig,
    logDestination: DestinationStream,
    additionalModules: Type[] = [],
    exitProcess: ExitProcess = exitCurrentProcess,
  ): DynamicModule {
    return {
      module: AppModule,
      imports: [
        GatewayConfigModule.register(config),
        LoggingModule.register(config, logDestination),
        DatabaseModule,
        AdminModule,
        TenantsModule,
        AuthModule,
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
