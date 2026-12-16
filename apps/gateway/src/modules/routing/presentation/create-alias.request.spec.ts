import { describe, expect, it } from 'vitest';
import { rejectionOf } from '../../../testing/pipe-rejection';
import { createAliasRequestSchema } from './create-alias.request';

const MAX_PROVIDER_LENGTH = 200;

function requestWithProvider(provider: string): unknown {
  return { name: 'fast', targets: [{ provider, model: 'gpt-4o-mini' }] };
}

describe('createAliasRequestSchema', () => {
  it('accepts a provider slug of exactly 200 characters', () => {
    const provider = 'p'.repeat(MAX_PROVIDER_LENGTH);

    expect(createAliasRequestSchema.parse(requestWithProvider(provider))).toEqual({
      name: 'fast',
      targets: [{ provider, model: 'gpt-4o-mini' }],
    });
  });

  it('rejects a provider slug longer than 200 characters before it reaches the catalog', () => {
    const rejection = rejectionOf(
      createAliasRequestSchema,
      requestWithProvider('p'.repeat(MAX_PROVIDER_LENGTH + 1)),
    );

    expect(rejection).toEqual({
      status: 400,
      body: expect.objectContaining({
        type: 'invalid_request_error',
        param: 'targets.0.provider',
        code: null,
      }) as unknown,
    });
  });
});
