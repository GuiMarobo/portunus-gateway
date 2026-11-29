import { Controller, Get, Module } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.factory';
import { MemoryLogDestination } from '../../testing/memory-log-destination';
import { TEST_ADMIN_API_KEY, testEnvironment } from '../../testing/test-environment';

const PROBE_URL = '/admin/probe';
const REACHED = { reached: true };
const INVALID_ADMIN_CREDENTIAL = {
  error: {
    message: expect.any(String) as unknown,
    type: 'invalid_request_error',
    param: null,
    code: 'invalid_api_key',
  },
};

@Controller('admin/probe')
class AdminProbeController {
  @Get()
  probe(): typeof REACHED {
    return REACHED;
  }
}

@Module({ controllers: [AdminProbeController] })
class AdminProbeModule {}

describe('admin credential on /admin routes', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createApp(testEnvironment({ LOG_LEVEL: 'silent' }), new MemoryLogDestination(), {
      additionalModules: [AdminProbeModule],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  function probe(headers: Record<string, string>) {
    return app.inject({ method: 'GET', url: PROBE_URL, headers });
  }

  it.each([
    ['no authorization header', {}],
    ['a scheme other than Bearer', { authorization: `Basic ${TEST_ADMIN_API_KEY}` }],
  ])('answers 401 in the OpenAI format when the request has %s', async (_case, headers) => {
    const response = await probe(headers);

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual(INVALID_ADMIN_CREDENTIAL);
  });

  it.each([
    ['the configured credential', `Bearer ${TEST_ADMIN_API_KEY}`, 200, REACHED],
    [
      'the configured credential with a lowercase scheme',
      `bearer ${TEST_ADMIN_API_KEY}`,
      200,
      REACHED,
    ],
    [
      'a wrong credential of the same length',
      `Bearer ${'x'.repeat(TEST_ADMIN_API_KEY.length)}`,
      401,
      INVALID_ADMIN_CREDENTIAL,
    ],
    [
      'a shorter wrong credential',
      `Bearer ${TEST_ADMIN_API_KEY.slice(1)}`,
      401,
      INVALID_ADMIN_CREDENTIAL,
    ],
  ])('answers a request presenting %s', async (_case, authorization, status, body) => {
    const response = await probe({ authorization });

    expect(response.statusCode).toBe(status);
    expect(response.json()).toEqual(body);
  });
});
