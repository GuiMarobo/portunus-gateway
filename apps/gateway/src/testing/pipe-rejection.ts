import { OpenAiError, type OpenAiErrorBody } from '@portunus/common';
import type { z } from 'zod';
import { ZodValidationPipe } from '../zod-validation.pipe';

export interface PipeRejection {
  readonly status: number;
  readonly body: OpenAiErrorBody;
}

export function rejectionOf(schema: z.ZodType, body: unknown): PipeRejection {
  try {
    new ZodValidationPipe(schema).transform(body);
  } catch (error) {
    if (error instanceof OpenAiError) {
      return { status: error.status, body: error.body };
    }
    throw error;
  }
  throw new Error('expected the pipe to reject the body');
}
