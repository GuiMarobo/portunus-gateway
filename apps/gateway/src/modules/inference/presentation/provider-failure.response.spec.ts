import { describe, expect, it } from 'vitest';
import { ProviderInvalidResponseError } from '../../providers/domain/provider-invalid-response.error';
import { ProviderNetworkError } from '../../providers/domain/provider-network.error';
import { ProviderStatusError } from '../../providers/domain/provider-status.error';
import { ProviderTimeoutError } from '../../providers/domain/provider-timeout.error';
import type { ProviderError } from '../../providers/domain/provider.error';
import { toProviderFailureError } from './provider-failure.response';

const PROVIDER_ERROR_BODY = {
  message: 'The model provider failed to process your request.',
  type: 'api_error',
  param: null,
  code: 'provider_error',
};

const PROVIDER_TIMEOUT_BODY = {
  message: 'The model provider did not respond in time. Please retry your request.',
  type: 'api_error',
  param: null,
  code: 'provider_timeout',
};

describe('provider failure at the HTTP boundary', () => {
  it.each<[string, ProviderError, number, object]>([
    ['a timeout', new ProviderTimeoutError(), 504, PROVIDER_TIMEOUT_BODY],
    ['a provider 500', new ProviderStatusError(500, undefined), 502, PROVIDER_ERROR_BODY],
    [
      'a provider 429, which the client did not cause',
      new ProviderStatusError(429, 'rate_limit_exceeded'),
      502,
      PROVIDER_ERROR_BODY,
    ],
    ['an invalid provider response', new ProviderInvalidResponseError(), 502, PROVIDER_ERROR_BODY],
    ['an unreachable provider', new ProviderNetworkError(), 502, PROVIDER_ERROR_BODY],
  ])(
    'answers %s with a generic OpenAI error that keeps the cause',
    (_case, failure, status, body) => {
      const error = toProviderFailureError(failure);

      expect(error.status).toBe(status);
      expect(error.toResponseBody()).toEqual({ error: body });
      expect(error.cause).toBe(failure);
    },
  );
});
