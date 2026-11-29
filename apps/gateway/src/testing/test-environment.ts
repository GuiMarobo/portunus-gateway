import type { RawEnvironment } from '@portunus/common';

export const UNREACHABLE_DATABASE_URL = 'postgres://portunus:unit_test_only@127.0.0.1:1/portunus';
export const TEST_ADMIN_API_KEY = 'unit-test-only-admin-key-0123456789';

export function testEnvironment(overrides: RawEnvironment = {}): RawEnvironment {
  return {
    DATABASE_URL: UNREACHABLE_DATABASE_URL,
    ADMIN_API_KEY: TEST_ADMIN_API_KEY,
    ...overrides,
  };
}
