import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.factory';
import { REDIS_CONNECTION_NAME } from './redis-connection';
import { MemoryLogDestination } from './testing/memory-log-destination';
import { startTestInfrastructure, type TestInfrastructure } from './testing/test-infrastructure';

const NEVER_ISSUED_KEY = `ptn_${'C'.repeat(43)}`;

describe('redis connection lifecycle', () => {
  let infrastructure: TestInfrastructure | undefined;

  beforeAll(async () => {
    infrastructure = await startTestInfrastructure();
  });

  afterAll(async () => {
    await infrastructure?.stop();
  });

  function started(): TestInfrastructure {
    if (!infrastructure) {
      throw new Error('test infrastructure did not start');
    }
    return infrastructure;
  }

  async function gatewayConnections(): Promise<number> {
    const clients = String(await started().redis.client.client('LIST'));
    return clients.split('\n').filter((line) => line.includes(`name=${REDIS_CONNECTION_NAME} `))
      .length;
  }

  it('closes the gateway connection when the gateway shuts down', async () => {
    const app = await createApp(
      started().environment({ LOG_LEVEL: 'silent' }),
      new MemoryLogDestination(),
    );
    await app.inject({
      method: 'GET',
      url: '/v1/models',
      headers: { authorization: `Bearer ${NEVER_ISSUED_KEY}` },
    });
    expect(await gatewayConnections()).toBe(1);

    await app.close();

    await expect.poll(gatewayConnections).toBe(0);
  });
});
