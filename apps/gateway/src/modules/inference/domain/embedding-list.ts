import type { Money } from '../../pricing/domain/money';
import type { EmbeddingVector } from '../../providers/domain/llm-provider';

export interface EmbeddingListUsage {
  readonly promptTokens: number;
  readonly totalTokens: number;
}

export interface EmbeddingList {
  readonly model: string;
  readonly provider: string;
  readonly vectors: readonly EmbeddingVector[];
  readonly usage: EmbeddingListUsage;
  readonly cost: Money | undefined;
}
