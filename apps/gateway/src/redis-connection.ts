import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { GatewayConfig } from './gateway-config';

export const REDIS_CONNECTION_NAME = 'portunus-gateway';
const CONNECTION_ERROR_MESSAGE = 'redis connection failed';
const CONNECTED_STATUS = 'ready';

@Injectable()
export class RedisConnection implements OnApplicationShutdown {
  readonly client: Redis;

  constructor(config: GatewayConfig, @InjectPinoLogger(RedisConnection.name) logger: PinoLogger) {
    this.client = new Redis(config.REDIS_URL, {
      lazyConnect: true,
      connectionName: REDIS_CONNECTION_NAME,
    });
    this.client.on('error', (error: Error) => {
      logger.error({ err: error }, CONNECTION_ERROR_MESSAGE);
    });
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.client.status === CONNECTED_STATUS) {
      await this.client.quit();
      return;
    }
    this.client.disconnect();
  }
}
