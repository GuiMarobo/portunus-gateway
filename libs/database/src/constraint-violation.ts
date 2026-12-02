const UNIQUE_VIOLATION_SQLSTATE = '23505';
const FOREIGN_KEY_VIOLATION_SQLSTATE = '23503';

interface PostgresErrorFields {
  readonly code?: unknown;
  readonly constraint?: unknown;
  readonly cause?: unknown;
}

function isConstraintViolation(error: unknown, sqlState: string, constraint: string): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const fields: PostgresErrorFields = error;
  if (fields.code === sqlState && fields.constraint === constraint) {
    return true;
  }
  return isConstraintViolation(fields.cause, sqlState, constraint);
}

export function isUniqueViolation(error: unknown, constraint: string): boolean {
  return isConstraintViolation(error, UNIQUE_VIOLATION_SQLSTATE, constraint);
}

export function isForeignKeyViolation(error: unknown, constraint: string): boolean {
  return isConstraintViolation(error, FOREIGN_KEY_VIOLATION_SQLSTATE, constraint);
}
