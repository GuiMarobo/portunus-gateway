import { Module } from '@nestjs/common';
import { GatewayConfig } from '../../gateway-config';
import { ListProvidersUseCase } from './application/list-providers.use-case';
import { LLM_PROVIDER, type LlmProvider } from './domain/llm-provider';
import { PROVIDER_CATALOG, type ProviderCatalog } from './domain/provider-catalog';
import { DrizzleProviderCatalog } from './infrastructure/drizzle-provider-catalog';
import { MockProviderAdapter } from './infrastructure/mock-provider.adapter';
import { ProvidersController } from './presentation/providers.controller';

@Module({
  controllers: [ProvidersController],
  providers: [
    {
      provide: LLM_PROVIDER,
      useFactory: (config: GatewayConfig): LlmProvider =>
        new MockProviderAdapter({
          baseUrl: config.PROVIDER_BASE_URL,
          apiKey: config.PROVIDER_API_KEY,
          timeoutMs: config.PROVIDER_TIMEOUT_MS,
        }),
      inject: [GatewayConfig],
    },
    { provide: PROVIDER_CATALOG, useClass: DrizzleProviderCatalog },
    {
      provide: ListProvidersUseCase,
      useFactory: (catalog: ProviderCatalog) => new ListProvidersUseCase(catalog),
      inject: [PROVIDER_CATALOG],
    },
  ],
  exports: [LLM_PROVIDER],
})
export class ProvidersModule {}
