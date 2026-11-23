const UNIQUE_VIOLATION_SQLSTATE = '23505';

interface PostgresErrorFields {
  readonly code?: unknown;
  readonly constraint?: unknown;
  readonly cause?: unknown;
}

export function isUniqueViolation(error: unknown, constraint: string): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const fields: PostgresErrorFields = error;
  if (fields.code === UNIQUE_VIOLATION_SQLSTATE && fields.constraint === constraint) {
    return true;
  }
  return isUniqueViolation(fields.cause, constraint);
}
