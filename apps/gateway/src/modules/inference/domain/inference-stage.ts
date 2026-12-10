import type { InferenceAnswer } from './inference-answer';
import type { InferenceContext } from './inference-context';

export type NextStage = (context: InferenceContext) => Promise<InferenceAnswer>;

export interface InferenceStage {
  readonly name: string;
  handle(context: InferenceContext, next: NextStage): Promise<InferenceAnswer>;
}
