import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { DEGRADED_DEPENDENCY_LOG_INTERVAL_MS, oncePerInterval } from '../../../once-per-interval';
import { PendingWrites } from '../application/pending-writes';

export const LAST_USED_DRAIN_TIMEOUT_MS = 2_000;
const WRITE_FAILED_MESSAGE = 'last used recording failed';
const WRITES_ABANDONED_MESSAGE = 'last used recordings still pending at shutdown were abandoned';

@Injectable()
export class LoggedPendingWrites extends PendingWrites implements OnApplicationShutdown {
  constructor(@InjectPinoLogger(LoggedPendingWrites.name) private readonly logger: PinoLogger) {
    super(
      oncePerInterval(
        (error, skipped) => {
          logger.warn({ err: error, skipped }, WRITE_FAILED_MESSAGE);
        },
        DEGRADED_DEPENDENCY_LOG_INTERVAL_MS,
        Date.now,
      ),
    );
  }

  async onApplicationShutdown(): Promise<void> {
    const abandoned = await this.settle(LAST_USED_DRAIN_TIMEOUT_MS);
    if (abandoned > 0) {
      this.logger.warn({ abandoned }, WRITES_ABANDONED_MESSAGE);
    }
  }
}
