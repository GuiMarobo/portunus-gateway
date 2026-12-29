import type { LlmProvider, ProviderCallContext } from '../../providers/domain/llm-provider';
import type { ProviderRegistry } from '../../providers/domain/provider-registry';
import type { AliasTarget } from '../../routing/domain/model-alias';
import type { InferenceAnswer } from '../domain/inference-answer';
import type { InferenceContext, InferenceRequest } from '../domain/inference-context';
import type { InferenceStage } from '../domain/inference-stage';
import { chatStreamEventsFrom } from './chat-stream-events';
import { PipelineAssemblyError } from './pipeline-assembly.error';

export class ProviderStage implements InferenceStage {
  readonly name = 'provider';

  constructor(private readonly providers: ProviderRegistry) {}

  async handle(context: InferenceContext): Promise<InferenceAnswer> {
    const { target } = context;
    if (target === undefined) {
      throw new PipelineAssemblyError('the provider stage ran before the router chose a target');
    }
    return callProvider(this.providers.get(target.provider), context.request, target, {
      tenantId: context.tenant.tenantId,
      requestId: context.requestId,
      signal: context.signal,
    });
  }
}

async function callProvider(
  provider: LlmProvider,
  request: InferenceRequest,
  target: AliasTarget,
  callContext: ProviderCallContext,
): Promise<InferenceAnswer> {
  switch (request.operation) {
    case 'chat':
      return {
        operation: 'chat',
        target,
        completion: await provider.chat({ ...request, model: target.model }, callContext),
      };
    case 'chat-stream': {
      const stream = await provider.chatStream({ ...request, model: target.model }, callContext);
      return {
        operation: 'chat-stream',
        target,
        providerRequestId: stream.providerRequestId,
        events: chatStreamEventsFrom(stream.events),
      };
    }
    case 'embeddings':
      return {
        operation: 'embeddings',
        target,
        embeddings: await provider.embed({ ...request, model: target.model }, callContext),
      };
  }
}
