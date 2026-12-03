import type { LlmProvider, ProviderCompletion } from '../../providers/domain/llm-provider';
import type { InferenceContext } from '../domain/inference-context';
import type { InferenceStage } from '../domain/inference-stage';

export class ProviderStage implements InferenceStage {
  readonly name = 'provider';

  constructor(private readonly provider: LlmProvider) {}

  handle(context: InferenceContext): Promise<ProviderCompletion> {
    return this.provider.chat(context.request, {
      tenantId: context.tenant.tenantId,
      requestId: context.requestId,
      signal: context.signal,
    });
  }
}
