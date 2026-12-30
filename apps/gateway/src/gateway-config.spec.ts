import { Injectable, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { ConfigValidationError } from '@portunus/common';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from './app.factory';
import { AppModule } from './app.module';
import { GatewayConfig } from './gateway-config';
import { MemoryLogDestination } from './testing/memory-log-destination';
import {
  TEST_ADMIN_API_KEY,
  TEST_MOCK_PROVIDER_API_KEY,
  TEST_OPENAI_API_KEY,
  testEnvironment,
  UNREACHABLE_DATABASE_URL,
  UNREACHABLE_PROVIDER_BASE_URL,
  UNREACHABLE_REDIS_URL,
} from './testing/test-environment';

const MIN_ADMIN_API_KEY_LENGTH = 32;
const OPENAI_DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const NO_MOCK_PROVIDER = { MOCK_PROVIDER_BASE_URL: undefined, MOCK_PROVIDER_API_KEY: undefined };

describe('gateway configuration', () => {
  let app: NestFastifyApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it.each([
    [
      {},
      {
        NODE_ENV: 'development',
        HOST: '0.0.0.0',
        PORT: 3000,
        LOG_LEVEL: 'info',
        LOG_PRETTY: false,
        SHUTDOWN_TIMEOUT_MS: 8000,
        DATABASE_URL: UNREACHABLE_DATABASE_URL,
        DATABASE_POOL_MAX: 10,
        DATABASE_STATEMENT_TIMEOUT_MS: 5000,
        REDIS_URL: UNREACHABLE_REDIS_URL,
        AUTH_CACHE_TTL_SECONDS: 60,
        AUTH_NEGATIVE_CACHE_TTL_SECONDS: 10,
        API_KEY_LAST_USED_THROTTLE_SECONDS: 60,
        ADMIN_API_KEY: TEST_ADMIN_API_KEY,
        MOCK_PROVIDER_BASE_URL: UNREACHABLE_PROVIDER_BASE_URL,
        MOCK_PROVIDER_API_KEY: TEST_MOCK_PROVIDER_API_KEY,
        OPENAI_BASE_URL: OPENAI_DEFAULT_BASE_URL,
        PROVIDER_TIMEOUT_MS: 30000,
        PROVIDER_STREAM_IDLE_TIMEOUT_MS: 30000,
        CHAT_BODY_LIMIT_BYTES: 1_048_576,
        CATALOG_CACHE_TTL_SECONDS: 30,
      },
    ],
    [
      {
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: '8080',
        LOG_LEVEL: 'warn',
        LOG_PRETTY: 'false',
      },
      {
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: 8080,
        LOG_LEVEL: 'warn',
        LOG_PRETTY: false,
      },
    ],
    [{ PORT: '1' }, { PORT: 1 }],
    [{ PORT: '65535' }, { PORT: 65535 }],
    [{ SHUTDOWN_TIMEOUT_MS: '1' }, { SHUTDOWN_TIMEOUT_MS: 1 }],
    [{ SHUTDOWN_TIMEOUT_MS: '300000' }, { SHUTDOWN_TIMEOUT_MS: 300_000 }],
    [{ DATABASE_POOL_MAX: '1' }, { DATABASE_POOL_MAX: 1 }],
    [{ DATABASE_POOL_MAX: '100' }, { DATABASE_POOL_MAX: 100 }],
    [{ DATABASE_STATEMENT_TIMEOUT_MS: '1' }, { DATABASE_STATEMENT_TIMEOUT_MS: 1 }],
    [
      { DATABASE_URL: 'postgresql://portunus:pw@db.internal:6432/portunus' },
      { DATABASE_URL: 'postgresql://portunus:pw@db.internal:6432/portunus' },
    ],
    [
      { REDIS_URL: 'rediss://default:pw@cache.internal:6380/2' },
      { REDIS_URL: 'rediss://default:pw@cache.internal:6380/2' },
    ],
    [{ AUTH_CACHE_TTL_SECONDS: '1' }, { AUTH_CACHE_TTL_SECONDS: 1 }],
    [{ AUTH_CACHE_TTL_SECONDS: '3600' }, { AUTH_CACHE_TTL_SECONDS: 3600 }],
    [{ AUTH_NEGATIVE_CACHE_TTL_SECONDS: '1' }, { AUTH_NEGATIVE_CACHE_TTL_SECONDS: 1 }],
    [{ AUTH_NEGATIVE_CACHE_TTL_SECONDS: '60' }, { AUTH_NEGATIVE_CACHE_TTL_SECONDS: 60 }],
    [{ API_KEY_LAST_USED_THROTTLE_SECONDS: '1' }, { API_KEY_LAST_USED_THROTTLE_SECONDS: 1 }],
    [{ API_KEY_LAST_USED_THROTTLE_SECONDS: '3600' }, { API_KEY_LAST_USED_THROTTLE_SECONDS: 3600 }],
    [
      { ADMIN_API_KEY: 'k'.repeat(MIN_ADMIN_API_KEY_LENGTH) },
      { ADMIN_API_KEY: 'k'.repeat(MIN_ADMIN_API_KEY_LENGTH) },
    ],
    [
      { MOCK_PROVIDER_BASE_URL: 'https://provider.internal:8443/scenarios/error=500/v1' },
      { MOCK_PROVIDER_BASE_URL: 'https://provider.internal:8443/scenarios/error=500/v1' },
    ],
    [
      {
        ...NO_MOCK_PROVIDER,
        OPENAI_API_KEY: TEST_OPENAI_API_KEY,
        OPENAI_BASE_URL: 'http://openai.internal:3001/v1',
      },
      { OPENAI_API_KEY: TEST_OPENAI_API_KEY, OPENAI_BASE_URL: 'http://openai.internal:3001/v1' },
    ],
    [
      { OPENAI_API_KEY: TEST_OPENAI_API_KEY },
      {
        MOCK_PROVIDER_BASE_URL: UNREACHABLE_PROVIDER_BASE_URL,
        MOCK_PROVIDER_API_KEY: TEST_MOCK_PROVIDER_API_KEY,
        OPENAI_API_KEY: TEST_OPENAI_API_KEY,
        OPENAI_BASE_URL: OPENAI_DEFAULT_BASE_URL,
      },
    ],
    [{ OPENAI_BASE_URL: '' }, { OPENAI_BASE_URL: OPENAI_DEFAULT_BASE_URL }],
    [{ PROVIDER_TIMEOUT_MS: '100' }, { PROVIDER_TIMEOUT_MS: 100 }],
    [{ PROVIDER_TIMEOUT_MS: '300000' }, { PROVIDER_TIMEOUT_MS: 300_000 }],
    [{ PROVIDER_STREAM_IDLE_TIMEOUT_MS: '100' }, { PROVIDER_STREAM_IDLE_TIMEOUT_MS: 100 }],
    [{ PROVIDER_STREAM_IDLE_TIMEOUT_MS: '300000' }, { PROVIDER_STREAM_IDLE_TIMEOUT_MS: 300_000 }],
    [{ CHAT_BODY_LIMIT_BYTES: '1024' }, { CHAT_BODY_LIMIT_BYTES: 1024 }],
    [{ CHAT_BODY_LIMIT_BYTES: '16777216' }, { CHAT_BODY_LIMIT_BYTES: 16_777_216 }],
    [{ CATALOG_CACHE_TTL_SECONDS: '1' }, { CATALOG_CACHE_TTL_SECONDS: 1 }],
    [{ CATALOG_CACHE_TTL_SECONDS: '300' }, { CATALOG_CACHE_TTL_SECONDS: 300 }],
    [
      { LOG_LEVEL: 'silent', LOG_PRETTY: 'true' },
      { LOG_LEVEL: 'silent', LOG_PRETTY: true },
    ],
  ])(
    'provides the configuration parsed from %j to the container',
    async (environment, expected) => {
      app = await createApp(testEnvironment(environment), new MemoryLogDestination());

      expect(app.get(GatewayConfig)).toMatchObject(expected);
    },
  );

  it.each([
    [{ OPENAI_API_KEY: '' }, 'OPENAI_API_KEY'],
    [
      {
        MOCK_PROVIDER_BASE_URL: '',
        MOCK_PROVIDER_API_KEY: '',
        OPENAI_API_KEY: TEST_OPENAI_API_KEY,
      },
      'MOCK_PROVIDER_BASE_URL',
    ],
    [
      {
        MOCK_PROVIDER_BASE_URL: '',
        MOCK_PROVIDER_API_KEY: '',
        OPENAI_API_KEY: TEST_OPENAI_API_KEY,
      },
      'MOCK_PROVIDER_API_KEY',
    ],
  ] as const)('treats the empty value in %j as %s not being set', async (environment, variable) => {
    app = await createApp(testEnvironment(environment), new MemoryLogDestination());

    expect(app.get(GatewayConfig)[variable]).toBeUndefined();
  });

  it('refuses to build the application without any provider configured', async () => {
    const error = await rejectionOf(
      createApp(testEnvironment(NO_MOCK_PROVIDER), new MemoryLogDestination()),
    );

    expect(error).toBeInstanceOf(ConfigValidationError);
    expect(error.message).toMatch(/^ {2}MOCK_PROVIDER_BASE_URL → .*OPENAI_API_KEY/m);
  });

  it('lists each invalid variable with its reason without echoing the received values', async () => {
    const error = await rejectionOf(
      createApp(
        {
          NODE_ENV: 'secret-environment',
          PORT: 'secret-port',
          DATABASE_URL: 'mysql://portunus:secret-password@db.internal/portunus',
          REDIS_URL: 'memcached://default:secret-password@cache.internal:11211',
          ADMIN_API_KEY: 'ptn_secret-admin-key-pasted-from-a-tenant',
          MOCK_PROVIDER_BASE_URL: 'ftp://secret-provider.internal/v1',
          MOCK_PROVIDER_API_KEY: 'sk-secret mock provider key',
          OPENAI_API_KEY: 'sk-secret openai key',
          OPENAI_BASE_URL: 'ftp://secret-openai.internal/v1',
          PROVIDER_TIMEOUT_MS: 'secret-timeout',
        },
        new MemoryLogDestination(),
      ),
    );

    expect(error).toBeInstanceOf(ConfigValidationError);
    expect(error.message.split('\n')).toEqual([
      'Invalid configuration:',
      expect.stringMatching(/^ {2}NODE_ENV → \S/),
      expect.stringMatching(/^ {2}PORT → \S/),
      expect.stringMatching(/^ {2}DATABASE_URL → \S/),
      expect.stringMatching(/^ {2}REDIS_URL → \S/),
      expect.stringMatching(/^ {2}ADMIN_API_KEY → \S/),
      expect.stringMatching(/^ {2}MOCK_PROVIDER_BASE_URL → \S/),
      expect.stringMatching(/^ {2}MOCK_PROVIDER_API_KEY → \S/),
      expect.stringMatching(/^ {2}OPENAI_API_KEY → \S/),
      expect.stringMatching(/^ {2}OPENAI_BASE_URL → \S/),
      expect.stringMatching(/^ {2}PROVIDER_TIMEOUT_MS → \S/),
    ]);
    expect(error.message).not.toContain('secret');
  });

  it.each([
    ['PORT', 'abc'],
    ['PORT', '8080.5'],
    ['PORT', '0x1F90'],
    ['PORT', '0'],
    ['PORT', '65536'],
    ['PORT', ''],
    ['NODE_ENV', 'staging'],
    ['HOST', ''],
    ['LOG_LEVEL', 'verbose'],
    ['LOG_PRETTY', 'yes'],
    ['SHUTDOWN_TIMEOUT_MS', '0'],
    ['SHUTDOWN_TIMEOUT_MS', 'abc'],
    ['SHUTDOWN_TIMEOUT_MS', '2.5'],
    ['SHUTDOWN_TIMEOUT_MS', '1e3'],
    ['SHUTDOWN_TIMEOUT_MS', '300001'],
    ['DATABASE_URL', undefined],
    ['DATABASE_URL', ''],
    ['DATABASE_URL', 'not-a-url'],
    ['DATABASE_URL', 'mysql://portunus:pw@db.internal/portunus'],
    ['DATABASE_POOL_MAX', '0'],
    ['DATABASE_POOL_MAX', '101'],
    ['DATABASE_POOL_MAX', 'abc'],
    ['DATABASE_STATEMENT_TIMEOUT_MS', '0'],
    ['DATABASE_STATEMENT_TIMEOUT_MS', 'abc'],
    ['DATABASE_STATEMENT_TIMEOUT_MS', '2.5'],
    ['REDIS_URL', undefined],
    ['REDIS_URL', 'http://cache.internal:6379'],
    ['AUTH_CACHE_TTL_SECONDS', '0'],
    ['AUTH_CACHE_TTL_SECONDS', '3601'],
    ['AUTH_NEGATIVE_CACHE_TTL_SECONDS', '0'],
    ['AUTH_NEGATIVE_CACHE_TTL_SECONDS', '61'],
    ['API_KEY_LAST_USED_THROTTLE_SECONDS', '0'],
    ['API_KEY_LAST_USED_THROTTLE_SECONDS', '3601'],
    ['ADMIN_API_KEY', undefined],
    ['ADMIN_API_KEY', ''],
    ['ADMIN_API_KEY', 'k'.repeat(MIN_ADMIN_API_KEY_LENGTH - 1)],
    ['ADMIN_API_KEY', `ptn_${'k'.repeat(MIN_ADMIN_API_KEY_LENGTH)}`],
    ['ADMIN_API_KEY', `${'k'.repeat(MIN_ADMIN_API_KEY_LENGTH)} k`],
    ['ADMIN_API_KEY', `${'k'.repeat(MIN_ADMIN_API_KEY_LENGTH)}\n`],
    ['MOCK_PROVIDER_BASE_URL', undefined],
    ['MOCK_PROVIDER_BASE_URL', 'not-a-url'],
    ['MOCK_PROVIDER_BASE_URL', 'ftp://provider.internal/v1'],
    ['MOCK_PROVIDER_API_KEY', undefined],
    ['MOCK_PROVIDER_API_KEY', 'sk-provider-key\n'],
    ['OPENAI_API_KEY', 'sk-openai key'],
    ['OPENAI_BASE_URL', 'not-a-url'],
    ['OPENAI_BASE_URL', 'ftp://openai.internal/v1'],
    ['PROVIDER_TIMEOUT_MS', '99'],
    ['PROVIDER_TIMEOUT_MS', '300001'],
    ['PROVIDER_TIMEOUT_MS', 'abc'],
    ['PROVIDER_STREAM_IDLE_TIMEOUT_MS', '99'],
    ['PROVIDER_STREAM_IDLE_TIMEOUT_MS', '300001'],
    ['PROVIDER_STREAM_IDLE_TIMEOUT_MS', 'abc'],
    ['CHAT_BODY_LIMIT_BYTES', '1023'],
    ['CHAT_BODY_LIMIT_BYTES', '16777217'],
    ['CHAT_BODY_LIMIT_BYTES', '2048.5'],
    ['CHAT_BODY_LIMIT_BYTES', '1MiB'],
    ['CATALOG_CACHE_TTL_SECONDS', '0'],
    ['CATALOG_CACHE_TTL_SECONDS', '301'],
  ])('refuses to build the application when %s is %j', async (variable, value) => {
    const error = await rejectionOf(
      createApp(testEnvironment({ [variable]: value }), new MemoryLogDestination()),
    );

    expect(error).toBeInstanceOf(ConfigValidationError);
    expect(error.message).toMatch(new RegExp(`^ {2}${variable} → \\S`, 'm'));
  });

  it('refuses pretty logs in production', async () => {
    const error = await rejectionOf(
      createApp(
        testEnvironment({ NODE_ENV: 'production', LOG_PRETTY: 'true' }),
        new MemoryLogDestination(),
      ),
    );

    expect(error).toBeInstanceOf(ConfigValidationError);
    expect(error.message).toMatch(/^ {2}LOG_PRETTY → \S/m);
  });

  it('injects the typed configuration into a constructor by its type alone', async () => {
    @Injectable()
    class ConfigConsumer {
      constructor(readonly config: GatewayConfig) {}
    }

    @Module({
      imports: [
        AppModule.register(
          new GatewayConfig(testEnvironment({ PORT: '8080' })),
          new MemoryLogDestination(),
        ),
      ],
      providers: [ConfigConsumer],
    })
    class ConsumerModule {}

    const context = await NestFactory.createApplicationContext(ConsumerModule, { logger: false });

    expect(context.get(ConfigConsumer).config.PORT).toBe(8080);
    await context.close();
  });
});

async function rejectionOf(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Error) {
      return error;
    }
  }
  throw new Error('expected the promise to reject with an Error');
}
