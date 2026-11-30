import { composeImage } from '@portunus/database/testing';
import { Redis } from 'ioredis';
import { GenericContainer, Wait } from 'testcontainers';

const REDIS_PORT = 6379;
const READY_LOG_LINE = /Ready to accept connections/;

export interface TestRedis {
  readonly url: string;
  readonly client: Redis;
  stop(): Promise<void>;
}

export async function startTestRedis(): Promise<TestRedis> {
  const container = await new GenericContainer(composeImage('REDIS_IMAGE'))
    .withExposedPorts(REDIS_PORT)
    .withWaitStrategy(Wait.forLogMessage(READY_LOG_LINE))
    .start();
  const url = `redis://${container.getHost()}:${String(container.getMappedPort(REDIS_PORT))}`;
  const client = new Redis(url);
  return {
    url,
    client,
    stop: async () => {
      await client.quit();
      await container.stop();
    },
  };
}
