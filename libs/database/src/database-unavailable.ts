const UNREACHABLE_NETWORK_CODES: ReadonlySet<string> = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
]);
const CONNECTION_EXCEPTION_SQLSTATE_CLASS = '08';
const SERVER_GOING_AWAY_SQLSTATES: ReadonlySet<string> = new Set(['57P01', '57P02', '57P03']);
const DRIVER_CONNECTION_FAILURE_MESSAGES: ReadonlySet<string> = new Set([
  'Connection terminated unexpectedly',
  'Connection terminated due to connection timeout',
  'timeout exceeded when trying to connect',
]);

interface DriverErrorFields {
  readonly code?: unknown;
  readonly message?: unknown;
  readonly cause?: unknown;
}

function meansUnavailable({ code, message }: DriverErrorFields): boolean {
  if (typeof code === 'string') {
    return (
      UNREACHABLE_NETWORK_CODES.has(code) ||
      SERVER_GOING_AWAY_SQLSTATES.has(code) ||
      code.startsWith(CONNECTION_EXCEPTION_SQLSTATE_CLASS)
    );
  }
  return typeof message === 'string' && DRIVER_CONNECTION_FAILURE_MESSAGES.has(message);
}

export function isDatabaseUnavailable(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const fields: DriverErrorFields = error;
  return meansUnavailable(fields) || isDatabaseUnavailable(fields.cause);
}
