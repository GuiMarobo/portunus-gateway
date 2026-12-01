import { Injectable, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { Redis } from 'ioredis';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { GatewayConfig } from './gateway-config';

export const REDIS_CONNECTION_NAME = 'portunus-gateway';
export const REDIS_COMMAND_TIMEOUT_MS = 250;
const REDIS_CONNECT_TIMEOUT_MS = 2_000;
const CONNECTION_ERROR_MESSAGE = 'redis connection failed';
const CONNECTED_STATUS = 'ready';

function keepRunningWithoutRedis(): void {
  return undefined;
}

@Injectable()
export class RedisConnection implements OnModuleInit, OnApplicationShutdown {
  readonly client: Redis;

  constructor(config: GatewayConfig, @InjectPinoLogger(RedisConnection.name) logger: PinoLogger) {
    this.client = new Redis(config.REDIS_URL, {
      lazyConnect: true,
      connectionName: REDIS_CONNECTION_NAME,
      enableOfflineQueue: false,
      commandTimeout: REDIS_COMMAND_TIMEOUT_MS,
      connectTimeout: REDIS_CONNECT_TIMEOUT_MS,
    });
    this.client.on('error', (error: Error) => {
      logger.error({ err: error }, CONNECTION_ERROR_MESSAGE);
    });
  }

  async onModuleInit(): Promise<void> {
    await this.client.connect().catch(keepRunningWithoutRedis);
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.client.status === CONNECTED_STATUS) {
      await this.client.quit();
      return;
    }
    this.client.disconnect();
  }
}
