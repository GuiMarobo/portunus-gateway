import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { OpenAiError, openAiErrors } from '@portunus/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

const UNKNOWN_ROUTE_MESSAGE = 'Unknown request URL.';
const UNREADABLE_BODY_MESSAGE =
  'We could not read the body of your request. Send it as valid JSON.';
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
    if (exception instanceof NotFoundException) {
      return openAiErrors.notFound(UNKNOWN_ROUTE_MESSAGE);
    }
    if (isRejectedByHttpServer(exception)) {
      return openAiErrors.badRequest(UNREADABLE_BODY_MESSAGE);
    }
    this.logger.error({ err: exception }, UNEXPECTED_ERROR_LOG_MESSAGE);
    return openAiErrors.internal();
  }
}

function isRejectedByHttpServer(exception: unknown): boolean {
  if (!(exception instanceof HttpException)) {
    return false;
  }
  const status = exception.getStatus();
  return status >= CLIENT_ERROR_MIN_STATUS && status < SERVER_ERROR_MIN_STATUS;
}
