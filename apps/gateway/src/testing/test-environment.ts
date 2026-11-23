import type { RawEnvironment } from '@portunus/common';

export const UNREACHABLE_DATABASE_URL = 'postgres://portunus:unit_test_only@127.0.0.1:1/portunus';

export function testEnvironment(overrides: RawEnvironment = {}): RawEnvironment {
  return { DATABASE_URL: UNREACHABLE_DATABASE_URL, ...overrides };
}
