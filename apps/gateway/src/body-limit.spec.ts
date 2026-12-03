import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from './app.factory';
import { MemoryLogDestination } from './testing/memory-log-destination';
import { testEnvironment } from './testing/test-environment';

describe('request body limit', () => {
  let app: NestFastifyApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('hands CHAT_BODY_LIMIT_BYTES to Fastify as the server-wide body limit', async () => {
    app = await createApp(
      testEnvironment({ CHAT_BODY_LIMIT_BYTES: '2048' }),
      new MemoryLogDestination(),
    );

    expect(app.getHttpAdapter().getInstance().initialConfig.bodyLimit).toBe(2048);
  });
});
