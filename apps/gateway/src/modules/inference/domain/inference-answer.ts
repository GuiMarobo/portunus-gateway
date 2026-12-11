import type { Money } from '../../pricing/domain/money';
import type {
  ProviderCompletion,
  ProviderEmbeddings,
  ProviderTokenUsage,
} from '../../providers/domain/llm-provider';
import type { AliasTarget } from '../../routing/domain/model-alias';

interface ServedAnswer {
  readonly target: AliasTarget;
  readonly cost?: Money;
}

export interface ChatAnswer extends ServedAnswer {
  readonly operation: 'chat';
  readonly completion: ProviderCompletion;
}

export interface EmbeddingsAnswer extends ServedAnswer {
  readonly operation: 'embeddings';
  readonly embeddings: ProviderEmbeddings;
}

export type InferenceAnswer = ChatAnswer | EmbeddingsAnswer;

export function tokenUsageOf(answer: InferenceAnswer): ProviderTokenUsage {
  return answer.operation === 'chat'
    ? answer.completion.usage
    : { promptTokens: answer.embeddings.usage.promptTokens, completionTokens: 0 };
}

export function providerRequestIdOf(answer: InferenceAnswer): string | undefined {
  return answer.operation === 'chat'
    ? answer.completion.providerRequestId
    : answer.embeddings.providerRequestId;
}
