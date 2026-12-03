import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { OpenAiError, openAiErrors } from '@portunus/common';
import { isDatabaseUnavailable } from '@portunus/database';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { DEGRADED_DEPENDENCY_LOG_INTERVAL_MS, oncePerInterval } from './once-per-interval';

const UNKNOWN_ROUTE_MESSAGE = 'Unknown request URL.';
const UNREADABLE_BODY_MESSAGE =
  'We could not read the body of your request. Send it as valid JSON.';
const UNSUPPORTED_MEDIA_TYPE_MESSAGE =
  'Unsupported content-type. Send the body as JSON with content-type application/json.';
const PAYLOAD_TOO_LARGE_MESSAGE = 'Your request body is too large.';
const REJECTED_REQUEST_MESSAGE = 'Your request was rejected.';
const CLIENT_ERROR_MESSAGES: ReadonlyMap<number, string> = new Map([
  [HttpStatus.BAD_REQUEST, UNREADABLE_BODY_MESSAGE],
  [HttpStatus.NOT_FOUND, UNKNOWN_ROUTE_MESSAGE],
  [HttpStatus.PAYLOAD_TOO_LARGE, PAYLOAD_TOO_LARGE_MESSAGE],
  [HttpStatus.UNSUPPORTED_MEDIA_TYPE, UNSUPPORTED_MEDIA_TYPE_MESSAGE],
]);
const CLIENT_ERROR_MIN_STATUS = 400;
const SERVER_ERROR_MIN_STATUS = 500;
const UNEXPECTED_ERROR_LOG_MESSAGE = 'unexpected error while handling request';
const SERVER_ERROR_LOG_MESSAGE = 'request failed with a server error';
const DATABASE_UNAVAILABLE_MESSAGE =
  'The service is temporarily unavailable. Please retry your request.';
const DATABASE_UNAVAILABLE_LOG_MESSAGE = 'database unavailable, answering 503';

@Catch()
export class OpenAiExceptionFilter implements ExceptionFilter {
  private readonly logDatabaseUnavailable: (error: unknown) => void;

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    @InjectPinoLogger(OpenAiExceptionFilter.name) private readonly logger: PinoLogger,
  ) {
    this.logDatabaseUnavailable = oncePerInterval(
      (error, skipped) => {
        this.logger.error({ err: error, skipped }, DATABASE_UNAVAILABLE_LOG_MESSAGE);
      },
      DEGRADED_DEPENDENCY_LOG_INTERVAL_MS,
      Date.now,
    );
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    const error = this.toOpenAiError(exception);
    const response: unknown = host.switchToHttp().getResponse();
    this.adapterHost.httpAdapter.reply(response, error.toResponseBody(), error.status);
  }

  private toOpenAiError(exception: unknown): OpenAiError {
    if (exception instanceof OpenAiError) {
      this.logIfServerError(exception);
      return exception;
    }
    if (isClientErrorException(exception)) {
      return clientError(exception.getStatus());
    }
    if (isDatabaseUnavailable(exception)) {
      this.logDatabaseUnavailable(exception);
      return openAiErrors.serviceUnavailable(DATABASE_UNAVAILABLE_MESSAGE);
    }
    this.logger.error({ err: exception }, UNEXPECTED_ERROR_LOG_MESSAGE);
    return openAiErrors.internal(serverErrorStatusOf(exception));
  }

  private logIfServerError(error: OpenAiError): void {
    if (error.status < SERVER_ERROR_MIN_STATUS) {
      return;
    }
    this.logger.error(
      { status: error.status, code: error.body.code, cause: causeNameOf(error) },
      SERVER_ERROR_LOG_MESSAGE,
    );
  }
}

function causeNameOf(error: Error): string | undefined {
  return error.cause instanceof Error ? error.cause.name : undefined;
}

function serverErrorStatusOf(exception: unknown): number {
  if (exception instanceof HttpException && exception.getStatus() >= SERVER_ERROR_MIN_STATUS) {
    return exception.getStatus();
  }
  return HttpStatus.INTERNAL_SERVER_ERROR;
}

function isClientErrorException(exception: unknown): exception is HttpException {
  if (!(exception instanceof HttpException)) {
    return false;
  }
  const status = exception.getStatus();
  return status >= CLIENT_ERROR_MIN_STATUS && status < SERVER_ERROR_MIN_STATUS;
}

function clientError(status: number): OpenAiError {
  return new OpenAiError(status, {
    message: CLIENT_ERROR_MESSAGES.get(status) ?? REJECTED_REQUEST_MESSAGE,
    type: 'invalid_request_error',
    param: null,
    code: null,
  });
}
