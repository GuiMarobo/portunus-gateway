import type { PipeTransform } from '@nestjs/common';
import { type OpenAiError, type OpenAiErrorCode, openAiErrors } from '@portunus/common';
import type { z } from 'zod';

type ValidationIssue = z.ZodError['issues'][number];
type IssuePath = ValidationIssue['path'];

const PARAM_SEPARATOR = '.';
const INVALID_BODY_MESSAGE = 'Invalid request body.';
const OPENAI_CODE_PARAM = 'openai_code';

type AttachableCode = Extract<OpenAiErrorCode, 'unsupported_parameter' | 'invalid_value'>;
type InvalidRequestFactory = (message: string, param?: string) => OpenAiError;

const errorByAttachedCode: Record<AttachableCode, InvalidRequestFactory> = {
  unsupported_parameter: openAiErrors.unsupportedParameter,
  invalid_value: openAiErrors.invalidValue,
};

export function withOpenAiCode(code: AttachableCode): Record<string, AttachableCode> {
  return { [OPENAI_CODE_PARAM]: code };
}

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
    throw errorFor(issue);
  }
}

function errorFor(issue: ValidationIssue | undefined): OpenAiError {
  if (!issue) {
    return openAiErrors.badRequest(INVALID_BODY_MESSAGE);
  }
  const [firstUnrecognizedKey] = issue.code === 'unrecognized_keys' ? issue.keys : [];
  if (firstUnrecognizedKey !== undefined) {
    return openAiErrors.unknownParameter(joinPath([...issue.path, firstUnrecognizedKey]));
  }
  const factory = factoryForAttachedCode(issue) ?? openAiErrors.badRequest;
  return factory(issue.message, paramOf(issue.path));
}

function factoryForAttachedCode(issue: ValidationIssue): InvalidRequestFactory | undefined {
  const attachedCode: unknown =
    issue.code === 'custom' ? issue.params?.[OPENAI_CODE_PARAM] : undefined;
  return isAttachableCode(attachedCode) ? errorByAttachedCode[attachedCode] : undefined;
}

function isAttachableCode(code: unknown): code is AttachableCode {
  return typeof code === 'string' && Object.hasOwn(errorByAttachedCode, code);
}

function paramOf(path: IssuePath): string | undefined {
  if (path.length === 0) {
    return undefined;
  }
  return joinPath(path);
}

function joinPath(path: IssuePath): string {
  return path.map(String).join(PARAM_SEPARATOR);
}
