import type { Money } from '../../pricing/domain/money';
import type { ProviderCompletion } from '../../providers/domain/llm-provider';
import type { AliasTarget } from '../../routing/domain/model-alias';

export interface InferenceAnswer {
  readonly target: AliasTarget;
  readonly completion: ProviderCompletion;
  readonly cost?: Money;
}
