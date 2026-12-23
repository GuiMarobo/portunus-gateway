import type { Money } from '../../pricing/domain/money';
import type { FinishReason } from '../../providers/domain/llm-provider';

export interface ChatCompletionUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
}

export interface ChatCompletion {
  readonly id: string;
  readonly created: number;
  readonly model: string;
  readonly provider: string;
  readonly message: { readonly role: 'assistant'; readonly content: string };
  readonly finishReason: FinishReason;
  readonly usage: ChatCompletionUsage;
  readonly cost: Money | undefined;
}
