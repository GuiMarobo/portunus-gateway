import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { OpenAiError, openAiErrors } from '@portunus/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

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

@Catch()
export class OpenAiExceptionFilter implements ExceptionFilter {
  constructor(
    private readonly adapterHost: HttpAdapterHost,
    @InjectPinoLogger(OpenAiExceptionFilter.name) private readonly logger: PinoLogger,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const error = this.toOpenAiError(exception);
    const response: unknown = host.switchToHttp().getResponse();
    this.adapterHost.httpAdapter.reply(response, error.toResponseBody(), error.status);
  }

  private toOpenAiError(exception: unknown): OpenAiError {
    if (exception instanceof OpenAiError) {
      return exception;
    }
    if (isClientErrorException(exception)) {
      return clientError(exception.getStatus());
    }
    this.logger.error({ err: exception }, UNEXPECTED_ERROR_LOG_MESSAGE);
    return openAiErrors.internal();
  }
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
