import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { rejectionOf } from '../../../testing/pipe-rejection';
import { listPricesQuerySchema } from './list-prices.query';
import { registerPriceRequestSchema } from './register-price.request';

const MAX_PROVIDER_LENGTH = 200;

const REGISTER_BODY = {
  model: 'mock-small',
  input_usd_per_1m: '0.15',
  output_usd_per_1m: '0.6',
};
const LIST_QUERY = { model: 'mock-small' };

const SCHEMAS: [string, z.ZodType, Record<string, unknown>][] = [
  ['registering a price', registerPriceRequestSchema, REGISTER_BODY],
  ['listing prices', listPricesQuerySchema, LIST_QUERY],
];

describe('the provider of a price', () => {
  it.each(SCHEMAS)('accepts a slug of exactly 200 characters when %s', (_case, schema, rest) => {
    const provider = 'p'.repeat(MAX_PROVIDER_LENGTH);

    expect(schema.parse({ ...rest, provider })).toMatchObject({ provider });
  });

  it.each(SCHEMAS)(
    'rejects a slug longer than 200 characters when %s, pointing at provider',
    (_case, schema, rest) => {
      const rejection = rejectionOf(schema, {
        ...rest,
        provider: 'p'.repeat(MAX_PROVIDER_LENGTH + 1),
      });

      expect(rejection).toEqual({
        status: 400,
        body: expect.objectContaining({
          type: 'invalid_request_error',
          param: 'provider',
          code: null,
        }) as unknown,
      });
    },
  );
});
