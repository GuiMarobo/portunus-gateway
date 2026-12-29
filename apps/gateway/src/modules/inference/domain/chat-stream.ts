import type { Money } from '../../pricing/domain/money';
import type { FinishReason, ProviderTokenUsage } from '../../providers/domain/llm-provider';

export interface ChatStreamEnd {
  readonly kind: 'end';
  readonly finishReason: FinishReason;
  readonly usage: ProviderTokenUsage | undefined;
  readonly cost?: Money;
}

export type ChatStreamEvent =
  { readonly kind: 'content-delta'; readonly content: string } | ChatStreamEnd;

export interface ChatStream {
  readonly id: string;
  readonly created: number;
  readonly model: string;
  readonly provider: string;
  readonly events: AsyncIterable<ChatStreamEvent>;
  readonly close: () => void;
}
