import type { Money } from '../../pricing/domain/money';
import type {
  ProviderCompletion,
  ProviderEmbeddings,
  ProviderTokenUsage,
} from '../../providers/domain/llm-provider';
import type { AliasTarget } from '../../routing/domain/model-alias';
import type { ChatStreamEvent } from './chat-stream';

interface ServedAnswer {
  readonly target: AliasTarget;
}

interface FinishedAnswer extends ServedAnswer {
  readonly cost?: Money;
}

export interface ChatAnswer extends FinishedAnswer {
  readonly operation: 'chat';
  readonly completion: ProviderCompletion;
}

export interface EmbeddingsAnswer extends FinishedAnswer {
  readonly operation: 'embeddings';
  readonly embeddings: ProviderEmbeddings;
}

export interface ChatStreamAnswer extends ServedAnswer {
  readonly operation: 'chat-stream';
  readonly providerRequestId: string | undefined;
  readonly events: AsyncIterable<ChatStreamEvent>;
}

export type FinishedInferenceAnswer = ChatAnswer | EmbeddingsAnswer;

export type InferenceAnswer = FinishedInferenceAnswer | ChatStreamAnswer;

export function tokenUsageOf(answer: FinishedInferenceAnswer): ProviderTokenUsage {
  return answer.operation === 'chat'
    ? answer.completion.usage
    : { promptTokens: answer.embeddings.usage.promptTokens, completionTokens: 0 };
}

export function providerRequestIdOf(answer: FinishedInferenceAnswer): string | undefined {
  return answer.operation === 'chat'
    ? answer.completion.providerRequestId
    : answer.embeddings.providerRequestId;
}
