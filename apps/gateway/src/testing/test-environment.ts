import type { RawEnvironment } from '@portunus/common';

export const UNREACHABLE_DATABASE_URL = 'postgres://portunus:unit_test_only@127.0.0.1:1/portunus';
export const UNREACHABLE_REDIS_URL = 'redis://127.0.0.1:1';
export const TEST_ADMIN_API_KEY = 'unit-test-only-admin-key-0123456789';
export const UNREACHABLE_PROVIDER_BASE_URL = 'http://127.0.0.1:1/v1';
export const TEST_MOCK_PROVIDER_API_KEY = 'unit-test-only-mock-provider-key';
export const TEST_OPENAI_API_KEY = 'unit-test-only-fake-openai-key';

export function testEnvironment(overrides: RawEnvironment = {}): RawEnvironment {
  return {
    DATABASE_URL: UNREACHABLE_DATABASE_URL,
    REDIS_URL: UNREACHABLE_REDIS_URL,
    ADMIN_API_KEY: TEST_ADMIN_API_KEY,
    MOCK_PROVIDER_BASE_URL: UNREACHABLE_PROVIDER_BASE_URL,
    MOCK_PROVIDER_API_KEY: TEST_MOCK_PROVIDER_API_KEY,
    ...overrides,
  };
}
