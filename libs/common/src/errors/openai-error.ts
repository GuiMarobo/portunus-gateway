export type OpenAiErrorType = 'invalid_request_error' | 'server_error' | 'api_error';

export type OpenAiErrorCode =
  | 'invalid_api_key'
  | 'conflict'
  | 'model_not_found'
  | 'service_unavailable'
  | 'unknown_parameter'
  | 'unsupported_parameter'
  | 'invalid_value'
  | 'provider_error'
  | 'provider_timeout';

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
  badGateway: 502,
  gatewayTimeout: 504,
} as const;

const INTERNAL_ERROR_MESSAGE = 'The server had an error while processing your request.';
const UNKNOWN_PARAMETER_MESSAGE_PREFIX = 'Unrecognized request argument supplied: ';
const MODEL_PARAM = 'model';
const PROVIDER_ERROR_MESSAGE = 'The model provider failed to process your request.';
const PROVIDER_TIMEOUT_MESSAGE =
  'The model provider did not respond in time. Please retry your request.';

export class OpenAiError extends Error {
  override readonly name = 'OpenAiError';

  constructor(
    readonly status: number,
    readonly body: OpenAiErrorBody,
    options?: ErrorOptions,
  ) {
    super(body.message, options);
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

function apiError(
  status: number,
  message: string,
  code: OpenAiErrorCode,
  options?: ErrorOptions,
): OpenAiError {
  return new OpenAiError(status, { message, type: 'api_error', param: null, code }, options);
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
  modelNotFound: (model: string): OpenAiError =>
    invalidRequest(
      HTTP_STATUS.notFound,
      `The model \`${model}\` does not exist or you do not have access to it.`,
      MODEL_PARAM,
      'model_not_found',
    ),
  conflict: (message: string): OpenAiError =>
    invalidRequest(HTTP_STATUS.conflict, message, null, 'conflict'),
  internal: (status: number = HTTP_STATUS.internalServerError): OpenAiError =>
    serverError(status, INTERNAL_ERROR_MESSAGE, null),
  serviceUnavailable: (message: string): OpenAiError =>
    serverError(HTTP_STATUS.serviceUnavailable, message, 'service_unavailable'),
  unknownParameter: (param: string): OpenAiError =>
    invalidRequest(
      HTTP_STATUS.badRequest,
      `${UNKNOWN_PARAMETER_MESSAGE_PREFIX}${param}`,
      param,
      'unknown_parameter',
    ),
  unsupportedParameter: (message: string, param?: string): OpenAiError =>
    invalidRequest(HTTP_STATUS.badRequest, message, param ?? null, 'unsupported_parameter'),
  invalidValue: (message: string, param?: string): OpenAiError =>
    invalidRequest(HTTP_STATUS.badRequest, message, param ?? null, 'invalid_value'),
  providerError: (options?: ErrorOptions): OpenAiError =>
    apiError(HTTP_STATUS.badGateway, PROVIDER_ERROR_MESSAGE, 'provider_error', options),
  providerTimeout: (options?: ErrorOptions): OpenAiError =>
    apiError(HTTP_STATUS.gatewayTimeout, PROVIDER_TIMEOUT_MESSAGE, 'provider_timeout', options),
};
