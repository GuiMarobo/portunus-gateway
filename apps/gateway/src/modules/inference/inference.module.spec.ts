import { Module, type INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterEach, describe, expect, it } from 'vitest';
import { GatewayConfig } from '../../gateway-config';
import { GatewayConfigModule } from '../../gateway-config.module';
import { LoggingModule } from '../../logging.module';
import { FixedClock } from '../../testing/fixed-clock';
import { MemoryLogDestination } from '../../testing/memory-log-destination';
import { testEnvironment } from '../../testing/test-environment';
import { ProviderNetworkError } from '../providers/domain/provider-network.error';
import { CompleteChatUseCase } from './application/complete-chat.use-case';
import type { InferenceContext } from './domain/inference-context';
import { InferenceModule } from './inference.module';

const NOW = new Date('2026-12-02T10:00:00.000Z');
const config = new GatewayConfig(testEnvironment());

@Module({
  imports: [
    GatewayConfigModule.register(config),
    LoggingModule.register(config, new MemoryLogDestination()),
    InferenceModule.register(new FixedClock(NOW)),
  ],
})
class AssemblyTestModule {}

const CONTEXT: InferenceContext = {
  tenant: {
    tenantId: '0199a000-0000-7000-8000-000000000002',
    apiKeyId: '0199a000-0000-7000-8000-000000000001',
    keyPrefix: 'ptn_01234567',
  },
  requestId: 'req-assembly',
  request: { model: 'gpt-4o', messages: [{ role: 'user', content: 'Hi' }] },
  signal: new AbortController().signal,
};

describe('InferenceModule', () => {
  let container: INestApplicationContext | undefined;

  afterEach(async () => {
    await container?.close();
  });

  it('resolves the chat use case wired to the provider adapter built from the gateway config', async () => {
    container = await NestFactory.createApplicationContext(AssemblyTestModule, { logger: false });

    const outcome = container.get(CompleteChatUseCase).execute(CONTEXT);

    await expect(outcome).rejects.toBeInstanceOf(ProviderNetworkError);
  });
});
