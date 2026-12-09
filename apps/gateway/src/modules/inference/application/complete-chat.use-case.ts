import type { Clock } from '../../../shared/domain/clock';
import type { MonotonicClock } from '../../../shared/domain/monotonic-clock';
import type { RandomSource } from '../../../shared/domain/random-source';
import type { ProviderCompletion } from '../../providers/domain/llm-provider';
import { ProviderStatusError } from '../../providers/domain/provider-status.error';
import { ProviderError } from '../../providers/domain/provider.error';
import type { ChatCompletion } from '../domain/chat-completion';
import { generateCompletionId } from '../domain/completion-id';
import type { InferenceContext, InferenceInput } from '../domain/inference-context';
import type { FailedProviderCall, InferenceObserver } from '../domain/inference-observer';
import type { InferencePipeline } from './inference-pipeline';

const MILLISECONDS_PER_SECOND = 1000;

export class CompleteChatUseCase {
  constructor(
    private readonly pipeline: InferencePipeline,
    private readonly clock: Clock,
    private readonly monotonicClock: MonotonicClock,
    private readonly random: RandomSource,
    private readonly observer: InferenceObserver,
  ) {}

  async execute(input: InferenceInput): Promise<ChatCompletion> {
    const context: InferenceContext = { ...input, acceptedAt: this.clock.now() };
    const startedAtMs = this.monotonicClock.nowMs();
    const answer = await this.runPipeline(context, startedAtMs);
    const { promptTokens, completionTokens } = answer.usage;
    this.observer.completed({
      model: context.request.model,
      durationMs: this.elapsedMsSince(startedAtMs),
      promptTokens,
      completionTokens,
      providerRequestId: answer.providerRequestId,
    });
    return {
      id: generateCompletionId(this.random),
      created: unixSeconds(this.clock.now()),
      model: context.request.model,
      message: { role: 'assistant', content: answer.content },
      finishReason: answer.finishReason,
      usage: { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens },
    };
  }

  private async runPipeline(
    context: InferenceContext,
    startedAtMs: number,
  ): Promise<ProviderCompletion> {
    try {
      return await this.pipeline.run(context);
    } catch (error) {
      if (error instanceof ProviderError) {
        this.observer.providerFailed(
          failedProviderCall(error, context.request.model, this.elapsedMsSince(startedAtMs)),
        );
      }
      throw error;
    }
  }

  private elapsedMsSince(startedAtMs: number): number {
    return this.monotonicClock.nowMs() - startedAtMs;
  }
}

function failedProviderCall(
  error: ProviderError,
  model: string,
  durationMs: number,
): FailedProviderCall {
  const statusFailure = error instanceof ProviderStatusError ? error : undefined;
  return {
    model,
    durationMs,
    failureKind: error.kind,
    providerStatus: statusFailure?.status,
    providerErrorCode: statusFailure?.code,
  };
}

function unixSeconds(instant: Date): number {
  return Math.floor(instant.getTime() / MILLISECONDS_PER_SECOND);
}
