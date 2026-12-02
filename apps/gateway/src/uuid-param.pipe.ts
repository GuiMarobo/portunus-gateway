import type { PipeTransform } from '@nestjs/common';
import { openAiErrors } from '@portunus/common';
import { z } from 'zod';

const uuidSchema = z.uuid();

export class UuidParamPipe implements PipeTransform<string, string> {
  constructor(private readonly notFoundMessage: string) {}

  transform(value: string): string {
    if (!uuidSchema.safeParse(value).success) {
      throw openAiErrors.notFound(this.notFoundMessage);
    }
    return value;
  }
}
