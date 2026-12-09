export type EmbeddingEncodingFormat = 'float' | 'base64';

export interface EmbeddingsRequest {
  readonly model: string;
  readonly input: readonly string[];
  readonly encodingFormat?: EmbeddingEncodingFormat | undefined;
  readonly dimensions?: number | undefined;
  readonly user?: string | undefined;
}
