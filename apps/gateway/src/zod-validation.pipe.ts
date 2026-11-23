import type { PipeTransform } from '@nestjs/common';
import { openAiErrors } from '@portunus/common';
import type { z } from 'zod';

type ValidationIssue = z.ZodError['issues'][number];

const PARAM_SEPARATOR = '.';
const INVALID_BODY_MESSAGE = 'Invalid request body.';

export class ZodValidationPipe<TSchema extends z.ZodType> implements PipeTransform<
  unknown,
  z.output<TSchema>
> {
  constructor(private readonly schema: TSchema) {}

  transform(value: unknown): z.output<TSchema> {
    const result = this.schema.safeParse(value);
    if (result.success) {
      return result.data;
    }
    const [issue] = result.error.issues;
    throw openAiErrors.badRequest(issue?.message ?? INVALID_BODY_MESSAGE, paramOf(issue));
  }
}

function paramOf(issue: ValidationIssue | undefined): string | undefined {
  if (!issue || issue.path.length === 0) {
    return undefined;
  }
  return issue.path.map(String).join(PARAM_SEPARATOR);
}
