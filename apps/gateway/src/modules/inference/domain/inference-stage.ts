import type { ProviderCompletion } from '../../providers/domain/llm-provider';
import type { InferenceContext } from './inference-context';

export type NextStage = (context: InferenceContext) => Promise<ProviderCompletion>;

export interface InferenceStage {
  readonly name: string;
  handle(context: InferenceContext, next: NextStage): Promise<ProviderCompletion>;
}
