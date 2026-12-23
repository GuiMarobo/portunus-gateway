import { describe, expect, it } from 'vitest';
import { rejectionOf } from '../../../testing/pipe-rejection';
import { ZodValidationPipe } from '../../../zod-validation.pipe';
import type { EmbeddingsRequest } from '../domain/embeddings-request';
import { embeddingsRequestSchema, toEmbeddingsRequest } from './embeddings.request';

const MAX_INPUTS = 2048;

const minimalRequest = { model: 'text-embedding-3-small', input: 'Hello' };

function accepted(body: unknown): unknown {
  return new ZodValidationPipe(embeddingsRequestSchema).transform(body);
}

function domainRequestOf(body: unknown): EmbeddingsRequest {
  return toEmbeddingsRequest(new ZodValidationPipe(embeddingsRequestSchema).transform(body));
}

function expectRejection(body: unknown, param: string, code: string | null): void {
  const rejection = rejectionOf(embeddingsRequestSchema, body);

  expect(rejection.status).toBe(400);
  expect(rejection.body).toMatchObject({ type: 'invalid_request_error', param, code });
}

function withField(field: string, value: unknown): Record<string, unknown> {
  return { ...minimalRequest, [field]: value };
}

function withoutField(field: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(minimalRequest).filter(([key]) => key !== field));
}

function texts(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `text ${String(index)}`);
}

describe('embeddings request schema: input', () => {
  it.each([
    ['input is missing', withoutField('input'), 'input'],
    ['input is null', withField('input', null), 'input'],
    ['input is an empty text', withField('input', ''), 'input'],
    ['input is an empty list', withField('input', []), 'input'],
    ['a listed text is empty', withField('input', ['a', 'b', '']), 'input.2'],
    ['input lists more than 2048 texts', withField('input', texts(MAX_INPUTS + 1)), 'input'],
    ['input is a list of token ids', withField('input', [1212, 318, 257]), 'input'],
    ['input is a list of token id lists', withField('input', [[1212, 318]]), 'input'],
  ])('rejects a request where %s', (_description, body, param) => {
    expectRejection(body, param, null);
  });

  it.each([
    ['a single text', withField('input', 'Hello')],
    ['a list of one text', withField('input', ['Hello'])],
    ['a list of 2048 texts', withField('input', texts(MAX_INPUTS))],
  ])('accepts %s as it came', (_description, body) => {
    expect(accepted(body)).toEqual(body);
  });
});

describe('embeddings request schema: other fields', () => {
  it.each([
    ['model', 'missing', withoutField('model')],
    ['model', 'empty', withField('model', '')],
    ['encoding_format', 'int8', withField('encoding_format', 'int8')],
    ['encoding_format', 'in upper case', withField('encoding_format', 'FLOAT')],
    ['dimensions', 'zero', withField('dimensions', 0)],
    ['dimensions', 'fractional', withField('dimensions', 1.5)],
    ['dimensions', 'as text', withField('dimensions', '256')],
    ['user', 'not a text', withField('user', 42)],
  ])('rejects %s %s', (field, _description, body) => {
    expectRejection(body, field, null);
  });

  it.each([
    ['encoding_format', 'float'],
    ['encoding_format', 'base64'],
    ['dimensions', 1],
    ['user', 'end-user-42'],
  ])('accepts %s = %j', (field, value) => {
    const body = withField(field, value);

    expect(accepted(body)).toEqual(body);
  });
});

describe('embeddings request schema: unknown fields', () => {
  it.each([['input_type'], ['encodingFormat'], ['messages']])(
    'rejects the unknown top-level field %s with unknown_parameter',
    (field) => {
      expectRejection(withField(field, 'x'), field, 'unknown_parameter');
    },
  );
});

describe('toEmbeddingsRequest', () => {
  const minimalDomainRequest = { model: 'text-embedding-3-small', input: ['Hello'] };

  it.each([
    ['a single text', 'Hello'],
    ['a list of one text', ['Hello']],
  ])('turns %s into a list of texts', (_description, input) => {
    expect(domainRequestOf(withField('input', input))).toEqual(minimalDomainRequest);
  });

  it.each([['encoding_format'], ['dimensions'], ['user']])(
    'treats %s = null as not sent',
    (field) => {
      expect(domainRequestOf(withField(field, null))).toEqual(minimalDomainRequest);
    },
  );

  it('carries every validated field into the domain embeddings request', () => {
    const body = {
      model: 'text-embedding-3-small',
      input: ['first', 'second'],
      encoding_format: 'base64',
      dimensions: 256,
      user: 'end-user-42',
    };

    expect(domainRequestOf(body)).toEqual({
      model: 'text-embedding-3-small',
      input: ['first', 'second'],
      encodingFormat: 'base64',
      dimensions: 256,
      user: 'end-user-42',
    });
  });
});
