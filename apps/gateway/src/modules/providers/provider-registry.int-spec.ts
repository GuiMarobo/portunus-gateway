import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.factory';
import { MemoryLogDestination } from '../../testing/memory-log-destination';
import { mockProviderBaseUrl } from '../../testing/mock-provider';
import { TEST_OPENAI_API_KEY, testEnvironment } from '../../testing/test-environment';
import { PROVIDER_REGISTRY, type ProviderRegistry } from './domain/provider-registry';
import { ProviderNotConfiguredError } from './domain/provider-not-configured.error';

const PROVIDER_REQUEST_ID = /^req_[0-9a-f]{32}$/;

describe('provider registry', () => {
  let app: NestFastifyApplication | undefined;
  let registry: ProviderRegistry;

  beforeAll(async () => {
    app = await createApp(
      testEnvironment({
        OPENAI_API_KEY: TEST_OPENAI_API_KEY,
        OPENAI_BASE_URL: mockProviderBaseUrl(),
        LOG_LEVEL: 'silent',
      }),
      new MemoryLogDestination(),
    );
    registry = app.get<ProviderRegistry>(PROVIDER_REGISTRY, { strict: false });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('hands out an openai adapter that talks to OPENAI_BASE_URL with OPENAI_API_KEY', async () => {
    const completion = await registry.get('openai').chat(
      { model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'Hello from the registry' }] },
      {
        tenantId: '0199a000-0000-7000-8000-000000000002',
        requestId: 'registry-request',
        signal: new AbortController().signal,
      },
    );

    expect(completion).toMatchObject({ model: 'gpt-4o-mini', finishReason: 'stop' });
    expect(completion.providerRequestId).toMatch(PROVIDER_REQUEST_ID);
  });

  it('streams a chat through the openai adapter', async () => {
    const stream = await registry.get('openai').chatStream(
      { model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'Hello from the registry' }] },
      {
        tenantId: '0199a000-0000-7000-8000-000000000002',
        requestId: 'registry-stream-request',
        signal: new AbortController().signal,
      },
    );
    const kinds: string[] = [];
    for await (const { kind } of stream.events) {
      kinds.push(kind);
    }

    expect(stream.model).toBe('gpt-4o-mini');
    expect(stream.providerRequestId).toMatch(PROVIDER_REQUEST_ID);
    expect(kinds.slice(-3)).toEqual(['content-delta', 'finish', 'usage']);
  });

  it('refuses to hand out a provider this instance has no configuration for', () => {
    expect(() => registry.get('anthropic')).toThrow(ProviderNotConfiguredError);
  });
});
