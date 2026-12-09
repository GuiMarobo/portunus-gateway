import type { ProviderCompletion } from '../../providers/domain/llm-provider';
import type { ProviderRegistry } from '../../providers/domain/provider-registry';
import { MOCK_PROVIDER_SLUG } from '../../providers/domain/provider-slugs';
import type { InferenceContext } from '../domain/inference-context';
import type { InferenceStage } from '../domain/inference-stage';

const PROVISIONAL_PROVIDER_SLUG = MOCK_PROVIDER_SLUG;

export class ProviderStage implements InferenceStage {
  readonly name = 'provider';

  constructor(private readonly providers: ProviderRegistry) {}

  async handle(context: InferenceContext): Promise<ProviderCompletion> {
    return this.providers.get(PROVISIONAL_PROVIDER_SLUG).chat(context.request, {
      tenantId: context.tenant.tenantId,
      requestId: context.requestId,
      signal: context.signal,
    });
  }
}
