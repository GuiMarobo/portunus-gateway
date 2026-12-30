import {
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
  LogController,
} from 'fastify';
import type { LogDestination } from './mock-app.factory';
import type { MockConfig } from './mock-config';
import { REQUEST_ID_HEADER } from './request-id';

const CREDENTIAL_HEADER_PATHS = [
  'req.headers.authorization',
  'req.headers["x-api-key"]',
  'req.headers.cookie',
];
const QUERY_STRING_SEPARATOR = '?';
const COMPLETED_REQUEST_MESSAGE = 'request completed';
const ERRORED_REQUEST_MESSAGE = 'request errored';
const CLIENT_CLOSED_MESSAGE = 'client closed the connection before the response finished';

export class SingleLineRequestLogController extends LogController {
  override incomingRequest(): void {
    return;
  }

  override requestCompleted(
    error: Error | null | undefined,
    request: FastifyRequest,
    reply: FastifyReply,
  ): void {
    const entry = { req: request, res: reply, responseTime: reply.elapsedTime };
    if (error) {
      reply.log.error({ ...entry, err: error }, ERRORED_REQUEST_MESSAGE);
      return;
    }
    reply.log.info(entry, COMPLETED_REQUEST_MESSAGE);
  }
}

export function logClientClosed(request: FastifyRequest, chunksSent?: number): void {
  request.log.info(
    { client_request_id: request.headers[REQUEST_ID_HEADER], chunks_sent: chunksSent },
    CLIENT_CLOSED_MESSAGE,
  );
}

export function loggerOptions(
  config: MockConfig,
  destination: LogDestination,
): NonNullable<FastifyServerOptions['logger']> {
  return {
    level: config.LOG_LEVEL,
    stream: destination,
    redact: CREDENTIAL_HEADER_PATHS,
    serializers: {
      req: (request) => ({
        method: request.method,
        url: pathOf(request.url),
        headers: request.headers,
      }),
      res: (reply) => ({ statusCode: reply.statusCode }),
    },
  };
}

function pathOf(url: string): string {
  const separatorIndex = url.indexOf(QUERY_STRING_SEPARATOR);
  return separatorIndex === -1 ? url : url.slice(0, separatorIndex);
}
