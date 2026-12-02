import { Injectable } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { DEGRADED_DEPENDENCY_LOG_INTERVAL_MS, oncePerInterval } from '../../../once-per-interval';
import type { CacheFailureHandler } from '../application/authenticate-api-key.use-case';

const CACHE_FAILURE_MESSAGE = 'api key cache unavailable, authenticating against the database';

@Injectable()
export class LoggedCacheFailures {
  readonly report: CacheFailureHandler;

  constructor(@InjectPinoLogger(LoggedCacheFailures.name) logger: PinoLogger) {
    this.report = oncePerInterval(
      (error, skipped) => {
        logger.warn({ err: error, skipped }, CACHE_FAILURE_MESSAGE);
      },
      DEGRADED_DEPENDENCY_LOG_INTERVAL_MS,
      Date.now,
    );
  }
}
