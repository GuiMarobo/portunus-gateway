import { OpenAiError, type OpenAiErrorBody } from '@portunus/common';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ZodValidationPipe, withOpenAiCode } from './zod-validation.pipe';

const VALUE_MARKER = 'secret-value-marker';

const chatLikeSchema = z.strictObject({
  model: z.string(),
  messages: z.array(z.strictObject({ role: z.string(), content: z.string() })),
});

function rejectionOf(schema: z.ZodType, body: unknown): { status: number; body: OpenAiErrorBody } {
  try {
    new ZodValidationPipe(schema).transform(body);
  } catch (error) {
    if (error instanceof OpenAiError) {
      return { status: error.status, body: error.body };
    }
    throw error;
  }
  throw new Error('expected the pipe to reject the body');
}

describe('ZodValidationPipe', () => {
  it.each([
    ['a missing top-level field', { messages: [] }, 'model'],
    [
      'a field nested in an array item',
      { model: 'm', messages: [{ role: 'user' }] },
      'messages.0.content',
    ],
    ['an undefined body', undefined, null],
  ])('points param at the path of %s, without a code', (_description, body, param) => {
    const rejection = rejectionOf(chatLikeSchema, body);

    expect(rejection.status).toBe(400);
    expect(rejection.body).toMatchObject({ type: 'invalid_request_error', param, code: null });
  });

  it.each([
    ['at the top level', { model: 'm', messages: [], temprature: 1 }, 'temprature'],
    [
      'inside an array item',
      { model: 'm', messages: [{ role: 'user', content: 'hi', foo: 1 }] },
      'messages.0.foo',
    ],
    ['among several, the first one', { model: 'm', messages: [], tools: [], n: 2 }, 'tools'],
  ])('answers an unrecognized key %s with unknown_parameter', (_description, body, param) => {
    const rejection = rejectionOf(chatLikeSchema, body);

    expect(rejection).toEqual({
      status: 400,
      body: {
        message: `Unrecognized request argument supplied: ${param}`,
        type: 'invalid_request_error',
        param,
        code: 'unknown_parameter',
      },
    });
  });

  it('passes on the OpenAI code the schema attached to the issue', () => {
    const schema = z.strictObject({
      stream: z.boolean().refine((stream) => !stream, {
        message: 'Streaming is not supported yet.',
        params: withOpenAiCode('unsupported_parameter'),
      }),
    });

    const rejection = rejectionOf(schema, { stream: true });

    expect(rejection).toEqual({
      status: 400,
      body: {
        message: 'Streaming is not supported yet.',
        type: 'invalid_request_error',
        param: 'stream',
        code: 'unsupported_parameter',
      },
    });
  });

  it.each([
    ['a value of the wrong type', { model: VALUE_MARKER, messages: VALUE_MARKER }],
    ['the value of an unrecognized key', { model: 'm', messages: [], extra: VALUE_MARKER }],
  ])('never echoes %s in the error', (_description, body) => {
    const rejection = rejectionOf(chatLikeSchema, body);

    expect(rejection.status).toBe(400);
    expect(JSON.stringify(rejection.body)).not.toContain(VALUE_MARKER);
  });
});
