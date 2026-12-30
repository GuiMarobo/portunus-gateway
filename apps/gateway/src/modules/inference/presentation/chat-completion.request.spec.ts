import { describe, expect, it } from 'vitest';
import { rejectionOf } from '../../../testing/pipe-rejection';
import { ZodValidationPipe } from '../../../zod-validation.pipe';
import type { ChatRequest } from '../domain/chat-request';
import { chatCompletionRequestSchema, toChatRequest } from './chat-completion.request';

const userMessage = { role: 'user', content: 'Hi' };

const minimalRequest = { model: 'gpt-4o-mini', messages: [userMessage] };

const fullRequest = {
  model: 'gpt-4o-mini',
  messages: [
    { role: 'system', content: 'Be brief.' },
    { role: 'developer', content: 'Answer in English.', name: 'policy' },
    { role: 'user', content: 'Hi', name: 'alice' },
    { role: 'assistant', content: '' },
  ],
  stream: false,
  temperature: 0.7,
  top_p: 0.9,
  max_tokens: 256,
  stop: ['\n\n', 'END'],
  presence_penalty: 0.5,
  frequency_penalty: -0.5,
  user: 'end-user-42',
};

function accepted(body: unknown): unknown {
  return new ZodValidationPipe(chatCompletionRequestSchema).transform(body);
}

function domainRequestOf(body: unknown): ChatRequest {
  return toChatRequest(new ZodValidationPipe(chatCompletionRequestSchema).transform(body));
}

function expectRejection(body: unknown, param: string, code: string | null): void {
  const rejection = rejectionOf(chatCompletionRequestSchema, body);

  expect(rejection.status).toBe(400);
  expect(rejection.body).toMatchObject({ type: 'invalid_request_error', param, code });
}

function withMessages(...messages: unknown[]): Record<string, unknown> {
  return { ...minimalRequest, messages };
}

function withField(field: string, value: unknown): Record<string, unknown> {
  return { ...minimalRequest, [field]: value };
}

function withoutField(field: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(minimalRequest).filter(([key]) => key !== field));
}

describe('chat completion request schema', () => {
  it.each([
    ['a minimal request', minimalRequest],
    ['a request with every supported field', fullRequest],
  ])('accepts %s as it came', (_description, body) => {
    expect(accepted(body)).toEqual(body);
  });

  it.each([
    ['model is missing', withoutField('model'), 'model'],
    ['model is empty', withField('model', ''), 'model'],
    ['model is null', withField('model', null), 'model'],
    ['messages is missing', withoutField('messages'), 'messages'],
    ['messages is empty', withField('messages', []), 'messages'],
    ['messages is not an array', withField('messages', 'Hi'), 'messages'],
    ['messages is null', withField('messages', null), 'messages'],
  ])('rejects a request where %s', (_description, body, param) => {
    expectRejection(body, param, null);
  });

  it.each([
    [
      'an unsupported role',
      withMessages(userMessage, { role: 'robot', content: 'Hi' }),
      'messages.1.role',
      null,
    ],
    [
      'the tool role',
      withMessages({ role: 'tool', content: '42', tool_call_id: 'call_1' }),
      'messages.0.role',
      null,
    ],
    ['no content', withMessages({ role: 'user' }), 'messages.0.content', null],
    ['numeric content', withMessages({ role: 'user', content: 42 }), 'messages.0.content', null],
    [
      'content as an array of parts',
      withMessages({ role: 'user', content: [{ type: 'text', text: 'Hi' }] }),
      'messages.0.content',
      null,
    ],
    ['a non-text name', withMessages({ ...userMessage, name: 7 }), 'messages.0.name', null],
    [
      'tool calls',
      withMessages({
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'f', arguments: '{}' } }],
      }),
      'messages.0.tool_calls',
      'unknown_parameter',
    ],
  ])('rejects a message with %s', (_description, body, param, code) => {
    expectRejection(body, param, code);
  });

  it.each([
    ['n', withField('n', 2)],
    ['tools', withField('tools', [])],
    ['temprature', withField('temprature', 0.5)],
  ])('rejects the unknown top-level field %s with unknown_parameter', (field, body) => {
    expectRejection(body, field, 'unknown_parameter');
  });

  it.each([
    ['stream', 'true'],
    ['temperature', '1'],
    ['temperature', -0.0001],
    ['temperature', 2.0001],
    ['top_p', '0.5'],
    ['top_p', -0.0001],
    ['top_p', 1.0001],
    ['presence_penalty', '0'],
    ['presence_penalty', -2.0001],
    ['presence_penalty', 2.0001],
    ['frequency_penalty', '0'],
    ['frequency_penalty', -2.0001],
    ['frequency_penalty', 2.0001],
    ['max_tokens', '10'],
    ['max_tokens', 0],
    ['max_tokens', 1.5],
    ['max_completion_tokens', '10'],
    ['max_completion_tokens', 0],
    ['max_completion_tokens', 1.5],
    ['stop', 5],
    ['stop', [1]],
    ['stop', []],
    ['stop', ['a', 'b', 'c', 'd', 'e']],
    ['user', 42],
  ])('rejects %s = %j', (field, value) => {
    expectRejection(withField(field, value), field, null);
  });

  it.each([
    ['stream', true],
    ['temperature', 0],
    ['temperature', 2],
    ['top_p', 0],
    ['top_p', 1],
    ['presence_penalty', -2],
    ['presence_penalty', 2],
    ['frequency_penalty', -2],
    ['frequency_penalty', 2],
    ['max_tokens', 1],
    ['stop', 'END'],
    ['stop', ['a', 'b', 'c', 'd']],
  ])('accepts %s = %j', (field, value) => {
    const body = withField(field, value);

    expect(accepted(body)).toEqual(body);
  });
});

describe('null in an optional parameter', () => {
  const minimalDomainRequest = {
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: 'Hi' }],
  };

  it.each([
    ['stream', withField('stream', null)],
    ['temperature', withField('temperature', null)],
    ['top_p', withField('top_p', null)],
    ['max_tokens', withField('max_tokens', null)],
    ['stop', withField('stop', null)],
    ['presence_penalty', withField('presence_penalty', null)],
    ['frequency_penalty', withField('frequency_penalty', null)],
    ['user', withField('user', null)],
    ['messages.0.name', withMessages({ ...userMessage, name: null })],
  ])('treats %s = null as not sent', (_field, body) => {
    expect(domainRequestOf(body)).toEqual(minimalDomainRequest);
  });
});

describe('max_completion_tokens', () => {
  it.each([
    ['alone', { max_completion_tokens: 256 }, 256],
    ['at its lower bound', { max_completion_tokens: 1 }, 1],
    ['next to a null max_tokens', { max_tokens: null, max_completion_tokens: 10 }, 10],
    ['as null', { max_completion_tokens: null }, undefined],
  ])('sets the domain output token limit when sent %s', (_description, limits, maxTokens) => {
    expect(domainRequestOf({ ...minimalRequest, ...limits }).maxTokens).toBe(maxTokens);
  });

  it('rejects max_tokens and max_completion_tokens sent together, pointing to max_tokens', () => {
    const body = { ...minimalRequest, max_tokens: 10, max_completion_tokens: 20 };

    expectRejection(body, 'max_tokens', 'invalid_value');
  });

  it('reports an out-of-range max_completion_tokens before the conflict of sending both', () => {
    const body = { ...minimalRequest, max_tokens: 10, max_completion_tokens: 0 };

    expectRejection(body, 'max_completion_tokens', null);
  });
});

describe('toChatRequest', () => {
  it('carries every validated field into the domain chat request', () => {
    const body = chatCompletionRequestSchema.parse(fullRequest);

    expect(toChatRequest(body)).toEqual({
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: 'Be brief.' },
        { role: 'developer', content: 'Answer in English.', name: 'policy' },
        { role: 'user', content: 'Hi', name: 'alice' },
        { role: 'assistant', content: '' },
      ],
      temperature: 0.7,
      topP: 0.9,
      maxTokens: 256,
      stop: ['\n\n', 'END'],
      presencePenalty: 0.5,
      frequencyPenalty: -0.5,
      user: 'end-user-42',
    });
  });
});

describe('stream_options', () => {
  const streamedRequest = { ...minimalRequest, stream: true };

  it.each([
    ['include_usage true', { ...streamedRequest, stream_options: { include_usage: true } }],
    ['include_usage false', { ...streamedRequest, stream_options: { include_usage: false } }],
    ['include_usage null', { ...streamedRequest, stream_options: { include_usage: null } }],
    ['stream_options null without stream', withField('stream_options', null)],
  ])('accepts %s', (_description, body) => {
    expect(accepted(body)).toEqual(body);
  });

  it.each([
    [
      'an unknown field inside it',
      { ...streamedRequest, stream_options: { include_usage: true, foo: 1 } },
      'stream_options.foo',
      'unknown_parameter',
    ],
    [
      'a non-boolean include_usage',
      { ...streamedRequest, stream_options: { include_usage: 'yes' } },
      'stream_options.include_usage',
      null,
    ],
  ])('rejects stream_options with %s', (_description, body, param, code) => {
    expectRejection(body, param, code);
  });

  it.each([
    ['stream false', withField('stream', false)],
    ['stream null', withField('stream', null)],
    ['no stream', minimalRequest],
  ])('rejects stream_options sent with %s, pointing to stream_options', (_description, body) => {
    expectRejection(
      { ...body, stream_options: { include_usage: true } },
      'stream_options',
      'invalid_value',
    );
  });
});
