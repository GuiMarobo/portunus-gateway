import {
  Body,
  Controller,
  Get,
  Module,
  Post,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { openAiErrors } from '@portunus/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.factory';
import { MemoryLogDestination } from './testing/memory-log-destination';
import { testEnvironment } from './testing/test-environment';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const LOOPBACK = '127.0.0.1';
const EPHEMERAL_PORT = 0;
const ERROR_LEVEL = 50;
const MALFORMED_JSON = '{"name": "secret-body-marker"';
const BODY_LIMIT_BYTES = 1024;
const OVERSIZED_JSON = JSON.stringify('a'.repeat(BODY_LIMIT_BYTES));
const INTERNAL_FAILURE = 'connection to storage refused: internal-detail-marker';
const DATABASE_DOWN = 'connect ECONNREFUSED 10.0.0.5:5432';
const UPSTREAM_DETAIL = 'upstream echoed the prompt: upstream-detail-marker';

class UpstreamFailure extends Error {
  override readonly name = 'UpstreamFailure';
  readonly body = UPSTREAM_DETAIL;
}

@Controller('probe')
class ProbeController {
  @Get('conflict')
  conflict(): never {
    throw openAiErrors.conflict('Tenant already exists.');
  }

  @Get('provider-failure')
  providerFailure(): never {
    throw openAiErrors.providerError({ cause: new UpstreamFailure(UPSTREAM_DETAIL) });
  }

  @Get('failure')
  failure(): never {
    throw new Error(INTERNAL_FAILURE);
  }

  @Get('database-down')
  databaseDown(): never {
    throw Object.assign(new Error(DATABASE_DOWN), { code: 'ECONNREFUSED' });
  }

  @Get('unauthorized')
  unauthorized(): never {
    throw new UnauthorizedException('internal-guard-detail');
  }

  @Get('framework-unavailable')
  frameworkUnavailable(): never {
    throw new ServiceUnavailableException('internal-framework-detail');
  }

  @Post('echo')
  echo(@Body() body: unknown): unknown {
    return body;
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

describe('errors in the OpenAI format', () => {
  const logs = new MemoryLogDestination();
  let app: NestFastifyApplication;
  let baseUrl: string;

  beforeAll(async () => {
    app = await createApp(
      testEnvironment({ LOG_LEVEL: 'info', CHAT_BODY_LIMIT_BYTES: String(BODY_LIMIT_BYTES) }),
      logs,
      {
        additionalModules: [ProbeModule],
      },
    );
    await app.listen(EPHEMERAL_PORT, LOOPBACK);
    baseUrl = await app.getUrl();
  });

  beforeEach(() => {
    logs.clear();
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers a known error with its status and OpenAI body', async () => {
    const response = await fetch(`${baseUrl}/probe/conflict`);

    expect(response.status).toBe(409);
    expect(response.headers.get('x-request-id')).toMatch(UUID_V4);
    expect(await response.json()).toEqual({
      error: {
        message: 'Tenant already exists.',
        type: 'invalid_request_error',
        param: null,
        code: 'conflict',
      },
    });
  });

  it.each([
    ['GET', '/does-not-exist'],
    ['POST', '/v1/unknown-secret-path'],
  ])('answers %s %s with a generic 404 that does not echo the path', async (method, path) => {
    const response = await fetch(`${baseUrl}${path}`, { method });
    const body = await response.text();

    expect(response.status).toBe(404);
    expect(response.headers.get('x-request-id')).toMatch(UUID_V4);
    expect(JSON.parse(body)).toEqual({
      error: {
        message: 'Unknown request URL.',
        type: 'invalid_request_error',
        param: null,
        code: null,
      },
    });
    expect(body).not.toContain(path);
  });

  it('answers an unexpected error with a generic 500 and logs the original error', async () => {
    const response = await fetch(`${baseUrl}/probe/failure`);
    const requestId = response.headers.get('x-request-id');

    expect(response.status).toBe(500);
    expect(requestId).toMatch(UUID_V4);
    expect(await response.json()).toEqual({
      error: {
        message: 'The server had an error while processing your request.',
        type: 'server_error',
        param: null,
        code: null,
      },
    });
    const errorEntry = logs
      .entries()
      .find((entry) => entry.level === ERROR_LEVEL && entry.request_id === requestId);
    expect(errorEntry).toMatchObject({
      request_id: requestId,
      err: { message: INTERNAL_FAILURE },
    });
  });

  it('keeps the status of a framework 5xx with a generic server_error body and logs it', async () => {
    const response = await fetch(`${baseUrl}/probe/framework-unavailable`);
    const body = await response.text();
    const requestId = response.headers.get('x-request-id');

    expect(response.status).toBe(503);
    expect(JSON.parse(body)).toEqual({
      error: {
        message: 'The server had an error while processing your request.',
        type: 'server_error',
        param: null,
        code: null,
      },
    });
    expect(body).not.toContain('internal-framework-detail');
    expect(
      logs
        .entries()
        .filter((entry) => entry.level === ERROR_LEVEL && entry.request_id === requestId),
    ).toHaveLength(1);
  });

  it('logs a thrown 5xx OpenAI error with its code and only the name of its cause', async () => {
    const response = await fetch(`${baseUrl}/probe/provider-failure`);
    const requestId = response.headers.get('x-request-id');

    expect(response.status).toBe(502);
    const errorLines = logs
      .lines()
      .filter(
        (line) =>
          line.includes(`"request_id":"${String(requestId)}"`) && line.includes('"level":50'),
      );
    expect(errorLines).toHaveLength(1);
    expect(JSON.parse(errorLines[0] ?? '{}')).toMatchObject({
      request_id: requestId,
      status: 502,
      code: 'provider_error',
      cause: 'UpstreamFailure',
    });
    expect(errorLines[0]).not.toContain('upstream-detail-marker');
  });

  it.each([
    ['an OpenAI 4xx', '/probe/conflict', 409],
    ['a framework 4xx', '/probe/unauthorized', 401],
  ])('leaves no error log for %s', async (_case, path, status) => {
    const response = await fetch(`${baseUrl}${path}`);
    const requestId = response.headers.get('x-request-id');

    expect(response.status).toBe(status);
    expect(
      logs
        .entries()
        .filter((entry) => entry.level === ERROR_LEVEL && entry.request_id === requestId),
    ).toEqual([]);
  });

  it('answers a database that cannot be reached with a 503 the client can retry, without the internal detail', async () => {
    const response = await fetch(`${baseUrl}/probe/database-down`);
    const body = await response.text();

    expect(response.status).toBe(503);
    expect(JSON.parse(body)).toEqual({
      error: {
        message: 'The service is temporarily unavailable. Please retry your request.',
        type: 'server_error',
        param: null,
        code: 'service_unavailable',
      },
    });
    expect(body).not.toContain('10.0.0.5');
  });

  it('answers a body Fastify cannot parse with a generic 400 that does not echo it', async () => {
    const response = await fetch(`${baseUrl}/probe/echo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: MALFORMED_JSON,
    });
    const body = await response.text();

    expect(response.status).toBe(400);
    expect(response.headers.get('x-request-id')).toMatch(UUID_V4);
    expect(JSON.parse(body)).toEqual({
      error: {
        message: 'We could not read the body of your request. Send it as valid JSON.',
        type: 'invalid_request_error',
        param: null,
        code: null,
      },
    });
    expect(body).not.toContain('secret-body-marker');
  });

  it.each([
    ['a framework 401', 'GET', '/probe/unauthorized', {}, 401, 'Your request was rejected.'],
    [
      'an unsupported content-type',
      'POST',
      '/probe/echo',
      { headers: { 'content-type': 'application/xml' }, body: '<name>x</name>' },
      415,
      'Unsupported content-type. Send the body as JSON with content-type application/json.',
    ],
    [
      'a body above the size limit',
      'POST',
      '/probe/echo',
      { headers: { 'content-type': 'application/json' }, body: OVERSIZED_JSON },
      413,
      'Your request body is too large.',
    ],
  ])(
    'keeps the status of %s with a generic message',
    async (_description, method, path, init: RequestInit, status, message) => {
      const response = await fetch(`${baseUrl}${path}`, { ...init, method });

      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({
        error: { message, type: 'invalid_request_error', param: null, code: null },
      });
    },
  );
});
