import { describe, expect, it } from 'vitest';
import { OpenAiError, openAiErrors } from './openai-error';

describe('OpenAI error factories', () => {
  it.each([
    [
      'bad request pointing at a field',
      openAiErrors.badRequest('Invalid name.', 'name'),
      400,
      { message: 'Invalid name.', type: 'invalid_request_error', param: 'name', code: null },
    ],
    [
      'invalid api key',
      openAiErrors.invalidApiKey('Invalid API key.'),
      401,
      {
        message: 'Invalid API key.',
        type: 'invalid_request_error',
        param: null,
        code: 'invalid_api_key',
      },
    ],
    [
      'not found',
      openAiErrors.notFound('Tenant not found.'),
      404,
      { message: 'Tenant not found.', type: 'invalid_request_error', param: null, code: null },
    ],
    [
      'conflict',
      openAiErrors.conflict('Tenant already exists.'),
      409,
      {
        message: 'Tenant already exists.',
        type: 'invalid_request_error',
        param: null,
        code: 'conflict',
      },
    ],
    [
      'internal server error',
      openAiErrors.internal(),
      500,
      {
        message: 'The server had an error while processing your request.',
        type: 'server_error',
        param: null,
        code: null,
      },
    ],
    [
      'service unavailable',
      openAiErrors.serviceUnavailable('Storage unavailable.'),
      503,
      {
        message: 'Storage unavailable.',
        type: 'server_error',
        param: null,
        code: 'service_unavailable',
      },
    ],
  ])('builds a %s error', (_description, error, status, body) => {
    expect(error).toBeInstanceOf(OpenAiError);
    expect(error.status).toBe(status);
    expect(error.toResponseBody()).toEqual({ error: body });
  });
});
