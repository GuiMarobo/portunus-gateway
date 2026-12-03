import { Module } from '@nestjs/common';
import { GatewayConfig } from '../../gateway-config';
import { LLM_PROVIDER, type LlmProvider } from './domain/llm-provider';
import { MockProviderAdapter } from './infrastructure/mock-provider.adapter';

@Module({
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
  ],
  exports: [LLM_PROVIDER],
})
export class ProvidersModule {}
