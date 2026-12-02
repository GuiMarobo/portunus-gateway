export type OpenAiErrorType = 'invalid_request_error' | 'server_error';

export type OpenAiErrorCode = 'invalid_api_key' | 'conflict' | 'service_unavailable';

export interface OpenAiErrorBody {
  readonly message: string;
  readonly type: OpenAiErrorType;
  readonly param: string | null;
  readonly code: OpenAiErrorCode | null;
}

export interface OpenAiErrorResponse {
  readonly error: OpenAiErrorBody;
}

const HTTP_STATUS = {
  badRequest: 400,
  unauthorized: 401,
  notFound: 404,
  conflict: 409,
  internalServerError: 500,
  serviceUnavailable: 503,
} as const;

const INTERNAL_ERROR_MESSAGE = 'The server had an error while processing your request.';

export class OpenAiError extends Error {
  override readonly name = 'OpenAiError';

  constructor(
    readonly status: number,
    readonly body: OpenAiErrorBody,
  ) {
    super(body.message);
  }

  toResponseBody(): OpenAiErrorResponse {
    return { error: this.body };
  }
}

function invalidRequest(
  status: number,
  message: string,
  param: string | null,
  code: OpenAiErrorCode | null,
): OpenAiError {
  return new OpenAiError(status, { message, type: 'invalid_request_error', param, code });
}

function serverError(status: number, message: string, code: OpenAiErrorCode | null): OpenAiError {
  return new OpenAiError(status, { message, type: 'server_error', param: null, code });
}

export const openAiErrors = {
  badRequest: (message: string, param?: string): OpenAiError =>
    invalidRequest(HTTP_STATUS.badRequest, message, param ?? null, null),
  invalidApiKey: (message: string): OpenAiError =>
    invalidRequest(HTTP_STATUS.unauthorized, message, null, 'invalid_api_key'),
  notFound: (message: string): OpenAiError =>
    invalidRequest(HTTP_STATUS.notFound, message, null, null),
  conflict: (message: string): OpenAiError =>
    invalidRequest(HTTP_STATUS.conflict, message, null, 'conflict'),
  internal: (): OpenAiError =>
    serverError(HTTP_STATUS.internalServerError, INTERNAL_ERROR_MESSAGE, null),
  serviceUnavailable: (message: string): OpenAiError =>
    serverError(HTTP_STATUS.serviceUnavailable, message, 'service_unavailable'),
};
