import type { RawEnvironment } from '@portunus/common';
import { startTestDatabase, type TestDatabase } from '@portunus/database/testing';
import { testEnvironment } from './test-environment';
import { startTestRedis, type TestRedis } from './test-redis';

export interface TestInfrastructure {
  readonly database: TestDatabase;
  readonly redis: TestRedis;
  environment(overrides?: RawEnvironment): RawEnvironment;
  stop(): Promise<void>;
}

export async function startTestInfrastructure(): Promise<TestInfrastructure> {
  const [database, redis] = await Promise.all([startTestDatabase(), startTestRedis()]);
  return {
    database,
    redis,
    environment: (overrides = {}) =>
      testEnvironment({ DATABASE_URL: database.url, REDIS_URL: redis.url, ...overrides }),
    stop: async () => {
      await Promise.all([database.stop(), redis.stop()]);
    },
  };
}
