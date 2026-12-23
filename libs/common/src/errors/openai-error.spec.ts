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
      'model not found',
      openAiErrors.modelNotFound('gpt-4o'),
      404,
      {
        message: 'The model `gpt-4o` does not exist or you do not have access to it.',
        type: 'invalid_request_error',
        param: 'model',
        code: 'model_not_found',
      },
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
    [
      'unknown parameter',
      openAiErrors.unknownParameter('messages.0.foo'),
      400,
      {
        message: 'Unrecognized request argument supplied: messages.0.foo',
        type: 'invalid_request_error',
        param: 'messages.0.foo',
        code: 'unknown_parameter',
      },
    ],
    [
      'unsupported parameter',
      openAiErrors.unsupportedParameter('Streaming is not supported yet.', 'stream'),
      400,
      {
        message: 'Streaming is not supported yet.',
        type: 'invalid_request_error',
        param: 'stream',
        code: 'unsupported_parameter',
      },
    ],
    [
      'provider error',
      openAiErrors.providerError(),
      502,
      {
        message: 'The model provider failed to process your request.',
        type: 'api_error',
        param: null,
        code: 'provider_error',
      },
    ],
    [
      'provider timeout',
      openAiErrors.providerTimeout(),
      504,
      {
        message: 'The model provider did not respond in time. Please retry your request.',
        type: 'api_error',
        param: null,
        code: 'provider_timeout',
      },
    ],
  ])('builds a %s error', (_description, error, status, body) => {
    expect(error).toBeInstanceOf(OpenAiError);
    expect(error.status).toBe(status);
    expect(error.toResponseBody()).toEqual({ error: body });
  });
});
