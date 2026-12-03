import { integerFromEnv } from '@portunus/common';
import { z } from 'zod';
import {
  DEFAULT_HTTP_HOST,
  DEFAULT_HTTP_PORT,
  MAX_TCP_PORT,
  MIN_TCP_PORT,
} from './http-server.constants';
import { API_KEY_PREFIX } from './modules/auth/domain/api-key-prefix';

const NODE_ENVIRONMENTS = ['development', 'test', 'production'] as const;
const DEFAULT_NODE_ENVIRONMENT = 'development';
const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
const DEFAULT_LOG_LEVEL = 'info';
const BOOLEAN_FLAGS = { true: true, false: false } as const;
const DEFAULT_LOG_PRETTY = false;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 8_000;
const MAX_SHUTDOWN_TIMEOUT_MS = 300_000;
const POSTGRES_URL_PROTOCOL = /^postgres(ql)?$/;
const DEFAULT_DATABASE_POOL_MAX = 10;
const MAX_DATABASE_POOL_MAX = 100;
const DEFAULT_DATABASE_STATEMENT_TIMEOUT_MS = 5_000;
const REDIS_URL_PROTOCOL = /^rediss?$/;
const DEFAULT_AUTH_CACHE_TTL_SECONDS = 60;
const MAX_AUTH_CACHE_TTL_SECONDS = 3_600;
const DEFAULT_AUTH_NEGATIVE_CACHE_TTL_SECONDS = 10;
const MAX_AUTH_NEGATIVE_CACHE_TTL_SECONDS = 60;
const DEFAULT_API_KEY_LAST_USED_THROTTLE_SECONDS = 60;
const MAX_API_KEY_LAST_USED_THROTTLE_SECONDS = 3_600;
const MIN_ADMIN_API_KEY_LENGTH = 32;
const WITHOUT_WHITESPACE = /^\S+$/;
const HTTP_URL_PROTOCOL = /^https?$/;
const DEFAULT_PROVIDER_TIMEOUT_MS = 30_000;
const MIN_PROVIDER_TIMEOUT_MS = 100;
const MAX_PROVIDER_TIMEOUT_MS = 300_000;
const BYTES_PER_KIB = 1024;
const BYTES_PER_MIB = 1024 * BYTES_PER_KIB;
const DEFAULT_CHAT_BODY_LIMIT_BYTES = BYTES_PER_MIB;
const MIN_CHAT_BODY_LIMIT_BYTES = BYTES_PER_KIB;
const MAX_CHAT_BODY_LIMIT_BYTES = 16 * BYTES_PER_MIB;

const booleanFlag = z.enum(['true', 'false']).transform((flag) => BOOLEAN_FLAGS[flag]);

export const gatewayConfigSchema = z
  .object({
    NODE_ENV: z.enum(NODE_ENVIRONMENTS).default(DEFAULT_NODE_ENVIRONMENT),
    HOST: z.string().min(1).default(DEFAULT_HTTP_HOST),
    PORT: integerFromEnv(z.number().min(MIN_TCP_PORT).max(MAX_TCP_PORT)).default(DEFAULT_HTTP_PORT),
    LOG_LEVEL: z.enum(LOG_LEVELS).default(DEFAULT_LOG_LEVEL),
    LOG_PRETTY: booleanFlag.default(DEFAULT_LOG_PRETTY),
    SHUTDOWN_TIMEOUT_MS: integerFromEnv(z.number().positive().max(MAX_SHUTDOWN_TIMEOUT_MS)).default(
      DEFAULT_SHUTDOWN_TIMEOUT_MS,
    ),
    DATABASE_URL: z.url({ protocol: POSTGRES_URL_PROTOCOL }),
    DATABASE_POOL_MAX: integerFromEnv(z.number().positive().max(MAX_DATABASE_POOL_MAX)).default(
      DEFAULT_DATABASE_POOL_MAX,
    ),
    DATABASE_STATEMENT_TIMEOUT_MS: integerFromEnv(z.number().positive()).default(
      DEFAULT_DATABASE_STATEMENT_TIMEOUT_MS,
    ),
    REDIS_URL: z.url({ protocol: REDIS_URL_PROTOCOL }),
    AUTH_CACHE_TTL_SECONDS: integerFromEnv(
      z.number().positive().max(MAX_AUTH_CACHE_TTL_SECONDS),
    ).default(DEFAULT_AUTH_CACHE_TTL_SECONDS),
    AUTH_NEGATIVE_CACHE_TTL_SECONDS: integerFromEnv(
      z.number().positive().max(MAX_AUTH_NEGATIVE_CACHE_TTL_SECONDS),
    ).default(DEFAULT_AUTH_NEGATIVE_CACHE_TTL_SECONDS),
    API_KEY_LAST_USED_THROTTLE_SECONDS: integerFromEnv(
      z.number().positive().max(MAX_API_KEY_LAST_USED_THROTTLE_SECONDS),
    ).default(DEFAULT_API_KEY_LAST_USED_THROTTLE_SECONDS),
    ADMIN_API_KEY: z
      .string()
      .min(MIN_ADMIN_API_KEY_LENGTH)
      .regex(WITHOUT_WHITESPACE, { message: 'must not contain whitespace' })
      .refine((key) => !key.startsWith(API_KEY_PREFIX), {
        message: `must not be a tenant API key (${API_KEY_PREFIX} prefix)`,
      }),
    PROVIDER_BASE_URL: z.url({ protocol: HTTP_URL_PROTOCOL }),
    PROVIDER_API_KEY: z.string().regex(WITHOUT_WHITESPACE, {
      message: 'must be non-empty and without whitespace',
    }),
    PROVIDER_TIMEOUT_MS: integerFromEnv(
      z.number().min(MIN_PROVIDER_TIMEOUT_MS).max(MAX_PROVIDER_TIMEOUT_MS),
    ).default(DEFAULT_PROVIDER_TIMEOUT_MS),
    CHAT_BODY_LIMIT_BYTES: integerFromEnv(
      z.number().min(MIN_CHAT_BODY_LIMIT_BYTES).max(MAX_CHAT_BODY_LIMIT_BYTES),
    ).default(DEFAULT_CHAT_BODY_LIMIT_BYTES),
  })
  .refine((config) => !(config.NODE_ENV === 'production' && config.LOG_PRETTY), {
    path: ['LOG_PRETTY'],
    message: 'pretty logs are not allowed in production',
  });
