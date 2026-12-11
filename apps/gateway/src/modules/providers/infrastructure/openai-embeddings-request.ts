import type {
  EmbeddingEncodingFormat,
  EmbeddingsRequest,
} from '../../inference/domain/embeddings-request';

export interface OpenAiEmbeddingsRequest {
  readonly model: string;
  readonly input: readonly string[];
  readonly encoding_format: EmbeddingEncodingFormat | undefined;
  readonly dimensions: number | undefined;
  readonly user: string | undefined;
}

export function toOpenAiEmbeddingsRequest(request: EmbeddingsRequest): OpenAiEmbeddingsRequest {
  return {
    model: request.model,
    input: request.input,
    encoding_format: request.encodingFormat,
    dimensions: request.dimensions,
    user: request.user,
  };
}
