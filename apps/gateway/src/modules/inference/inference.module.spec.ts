import { Global, Module, type INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterEach, describe, expect, it } from 'vitest';
import { FixedClock } from '../../testing/fixed-clock';
import { LLM_PROVIDER, type LlmProvider } from '../providers/domain/llm-provider';
import { CompleteChatUseCase } from './application/complete-chat.use-case';
import type { InferenceContext } from './domain/inference-context';
import { InferenceModule } from './inference.module';

const NOW = new Date('2026-12-02T10:00:00.000Z');
const NOW_UNIX_SECONDS = 1796205600;

const fakeProvider: LlmProvider = {
  chat: () =>
    Promise.resolve({
      content: 'Hello from the fake provider',
      finishReason: 'stop',
      model: 'gpt-4o',
      usage: { promptTokens: 3, completionTokens: 4 },
      providerRequestId: undefined,
    }),
};

@Global()
@Module({
  providers: [{ provide: LLM_PROVIDER, useValue: fakeProvider }],
  exports: [LLM_PROVIDER],
})
class FakeProviderModule {}

@Module({ imports: [FakeProviderModule, InferenceModule.register(new FixedClock(NOW))] })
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

  it('resolves the chat use case wired to the declared stages and the bound provider', async () => {
    container = await NestFactory.createApplicationContext(AssemblyTestModule, { logger: false });

    const completion = await container.get(CompleteChatUseCase).execute(CONTEXT);

    expect(completion).toMatchObject({
      created: NOW_UNIX_SECONDS,
      message: { role: 'assistant', content: 'Hello from the fake provider' },
      usage: { promptTokens: 3, completionTokens: 4, totalTokens: 7 },
    });
    expect(completion.id).toMatch(/^chatcmpl-[0-9A-Za-z]{24}$/);
  });
});
