import type { ProviderCompletion } from '../../providers/domain/llm-provider';
import type { InferenceContext } from '../domain/inference-context';
import type { InferenceStage } from '../domain/inference-stage';
import { PipelineAssemblyError } from './pipeline-assembly.error';

export class InferencePipeline {
  constructor(private readonly stages: readonly InferenceStage[]) {
    if (stages.length === 0) {
      throw new PipelineAssemblyError('inference pipeline has no stages');
    }
  }

  run(context: InferenceContext): Promise<ProviderCompletion> {
    return this.dispatch(0, context);
  }

  private async dispatch(index: number, context: InferenceContext): Promise<ProviderCompletion> {
    const stage = this.stages[index];
    if (stage === undefined) {
      throw new PipelineAssemblyError('the last inference stage called next');
    }
    return stage.handle(context, (nextContext) => this.dispatch(index + 1, nextContext));
  }
}
