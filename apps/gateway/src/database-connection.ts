import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { createDatabaseClient, type Database, type DatabaseClient } from '@portunus/database';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { GatewayConfig } from './gateway-config';

const DATABASE_APPLICATION_NAME = 'portunus-gateway';
const IDLE_CLIENT_ERROR_MESSAGE = 'idle database client failed';

@Injectable()
export class DatabaseConnection implements OnApplicationShutdown {
  private readonly client: DatabaseClient;

  constructor(
    config: GatewayConfig,
    @InjectPinoLogger(DatabaseConnection.name) logger: PinoLogger,
  ) {
    this.client = createDatabaseClient({
      url: config.DATABASE_URL,
      poolMax: config.DATABASE_POOL_MAX,
      statementTimeoutMs: config.DATABASE_STATEMENT_TIMEOUT_MS,
      applicationName: DATABASE_APPLICATION_NAME,
      onIdleClientError: (error) => {
        logger.error({ err: error }, IDLE_CLIENT_ERROR_MESSAGE);
      },
    });
  }

  get db(): Database {
    return this.client.db;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.client.close();
  }
}
