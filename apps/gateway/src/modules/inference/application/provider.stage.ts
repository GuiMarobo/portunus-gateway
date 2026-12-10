import type { ProviderRegistry } from '../../providers/domain/provider-registry';
import type { InferenceAnswer } from '../domain/inference-answer';
import type { InferenceContext } from '../domain/inference-context';
import type { InferenceStage } from '../domain/inference-stage';
import { PipelineAssemblyError } from './pipeline-assembly.error';

export class ProviderStage implements InferenceStage {
  readonly name = 'provider';

  constructor(private readonly providers: ProviderRegistry) {}

  async handle(context: InferenceContext): Promise<InferenceAnswer> {
    const { target } = context;
    if (target === undefined) {
      throw new PipelineAssemblyError('the provider stage ran before the router chose a target');
    }
    const completion = await this.providers.get(target.provider).chat(
      { ...context.request, model: target.model },
      {
        tenantId: context.tenant.tenantId,
        requestId: context.requestId,
        signal: context.signal,
      },
    );
    return { target, completion };
  }
}
