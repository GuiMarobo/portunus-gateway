import { z } from 'zod';
import type { EmbeddingList } from '../domain/embedding-list';

const LIST_OBJECT = 'list';
const EMBEDDING_OBJECT = 'embedding';

const nonNegativeIntegerSchema = z.number().int().nonnegative();

const embeddingSchema = z.object({
  object: z.literal(EMBEDDING_OBJECT),
  index: nonNegativeIntegerSchema,
  embedding: z.union([z.array(z.number()).readonly(), z.string()]),
});

export const embeddingsResponseSchema = z.object({
  object: z.literal(LIST_OBJECT),
  data: z.array(embeddingSchema),
  model: z.string(),
  usage: z.object({
    prompt_tokens: nonNegativeIntegerSchema,
    total_tokens: nonNegativeIntegerSchema,
  }),
});

export type EmbeddingsResponse = z.infer<typeof embeddingsResponseSchema>;

export function toEmbeddingsResponse(list: EmbeddingList): EmbeddingsResponse {
  return {
    object: LIST_OBJECT,
    data: list.vectors.map((embedding, index) => ({ object: EMBEDDING_OBJECT, index, embedding })),
    model: list.model,
    usage: { prompt_tokens: list.usage.promptTokens, total_tokens: list.usage.totalTokens },
  };
}
