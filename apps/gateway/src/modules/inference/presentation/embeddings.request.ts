import { z } from 'zod';
import type { EmbeddingEncodingFormat, EmbeddingsRequest } from '../domain/embeddings-request';

const MAX_INPUTS = 2048;
const ENCODING_FORMATS = ['float', 'base64'] as const satisfies readonly EmbeddingEncodingFormat[];

const inputTextSchema = z.string().nonempty();

const inputSchema = z.union([inputTextSchema, z.array(inputTextSchema).nonempty().max(MAX_INPUTS)]);

export const embeddingsRequestSchema = z.strictObject({
  model: z.string().nonempty(),
  input: inputSchema,
  encoding_format: z.enum(ENCODING_FORMATS).nullish(),
  dimensions: z.number().int().positive().nullish(),
  user: z.string().nullish(),
});

export type EmbeddingsRequestBody = z.infer<typeof embeddingsRequestSchema>;

export function toEmbeddingsRequest(body: EmbeddingsRequestBody): EmbeddingsRequest {
  return {
    model: body.model,
    input: typeof body.input === 'string' ? [body.input] : body.input,
    encodingFormat: body.encoding_format ?? undefined,
    dimensions: body.dimensions ?? undefined,
    user: body.user ?? undefined,
  };
}
