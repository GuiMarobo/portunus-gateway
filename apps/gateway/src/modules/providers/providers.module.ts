import { Module } from '@nestjs/common';
import { GatewayConfig } from '../../gateway-config';
import { ListProvidersUseCase } from './application/list-providers.use-case';
import { PROVIDER_CATALOG, type ProviderCatalog } from './domain/provider-catalog';
import { PROVIDER_REGISTRY, type ProviderRegistry } from './domain/provider-registry';
import { ConfiguredProviderRegistry } from './infrastructure/configured-provider-registry';
import { configuredProviders } from './infrastructure/configured-providers';
import { DrizzleProviderCatalog } from './infrastructure/drizzle-provider-catalog';
import { ProvidersController } from './presentation/providers.controller';

@Module({
  controllers: [ProvidersController],
  providers: [
    {
      provide: PROVIDER_REGISTRY,
      useFactory: (config: GatewayConfig): ProviderRegistry =>
        new ConfiguredProviderRegistry(configuredProviders(config)),
      inject: [GatewayConfig],
    },
    { provide: PROVIDER_CATALOG, useClass: DrizzleProviderCatalog },
    {
      provide: ListProvidersUseCase,
      useFactory: (catalog: ProviderCatalog, registry: ProviderRegistry) =>
        new ListProvidersUseCase(catalog, registry),
      inject: [PROVIDER_CATALOG, PROVIDER_REGISTRY],
    },
  ],
  exports: [PROVIDER_REGISTRY],
})
export class ProvidersModule {}
