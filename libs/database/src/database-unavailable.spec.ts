import { DrizzleQueryError } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { isDatabaseUnavailable } from './database-unavailable';

function withCode(message: string, code: string): Error {
  return Object.assign(new Error(message), { code });
}

function failedQuery(cause: Error): DrizzleQueryError {
  return new DrizzleQueryError('select 1', [], cause);
}

describe('isDatabaseUnavailable', () => {
  it.each([
    ['the server refused the connection', withCode('connect ECONNREFUSED', 'ECONNREFUSED'), true],
    [
      'the server is shutting down (57P01)',
      withCode('terminating connection due to administrator command', '57P01'),
      true,
    ],
    ['a connection exception (class 08)', withCode('connection failure', '08006'), true],
    ['the connection dropped mid-query', new Error('Connection terminated unexpectedly'), true],
    ['the pool timed out connecting', new Error('timeout exceeded when trying to connect'), true],
    ['a unique violation', withCode('duplicate key value', '23505'), false],
    ['a bug in the query code', new TypeError('cannot read properties of undefined'), false],
  ])('tells whether %s means the database is unavailable', (_case, cause, unavailable) => {
    expect(isDatabaseUnavailable(failedQuery(cause))).toBe(unavailable);
  });
});
