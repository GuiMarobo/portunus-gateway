import type { Clock } from '../../../shared/domain/clock';
import type { MonotonicClock } from '../../../shared/domain/monotonic-clock';
import { ProviderStatusError } from '../../providers/domain/provider-status.error';
import { ProviderError } from '../../providers/domain/provider.error';
import {
  type InferenceAnswer,
  providerRequestIdOf,
  tokenUsageOf,
} from '../domain/inference-answer';
import { InferenceCancelledError } from '../domain/inference-cancelled.error';
import type { InferenceContext, InferenceInput } from '../domain/inference-context';
import type { FailedProviderCall, InferenceObserver } from '../domain/inference-observer';
import type { InferencePipeline } from './inference-pipeline';

export class InferenceRunner {
  constructor(
    private readonly pipeline: InferencePipeline,
    private readonly clock: Clock,
    private readonly monotonicClock: MonotonicClock,
    private readonly observer: InferenceObserver,
  ) {}

  async run(input: InferenceInput): Promise<InferenceAnswer> {
    const context: InferenceContext = { ...input, acceptedAt: this.clock.now() };
    const startedAtMs = this.monotonicClock.nowMs();
    const answer = await this.runPipeline(context, startedAtMs);
    if (answer.operation === 'chat-stream') {
      return answer;
    }
    const { promptTokens, completionTokens } = tokenUsageOf(answer);
    this.observer.completed({
      operation: answer.operation,
      alias: context.request.model,
      provider: answer.target.provider,
      model: answer.target.model,
      durationMs: this.elapsedMsSince(startedAtMs),
      promptTokens,
      completionTokens,
      providerRequestId: providerRequestIdOf(answer),
      cost: answer.cost,
    });
    return answer;
  }

  private async runPipeline(
    context: InferenceContext,
    startedAtMs: number,
  ): Promise<InferenceAnswer> {
    try {
      return await this.pipeline.run(context);
    } catch (error) {
      if (context.signal.aborted) {
        this.observer.cancelled({
          operation: context.request.operation,
          alias: context.request.model,
          durationMs: this.elapsedMsSince(startedAtMs),
        });
        throw new InferenceCancelledError();
      }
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
  alias: string,
  durationMs: number,
): FailedProviderCall {
  const statusFailure = error instanceof ProviderStatusError ? error : undefined;
  return {
    alias,
    durationMs,
    failureKind: error.kind,
    providerStatus: statusFailure?.status,
    providerErrorCode: statusFailure?.code,
  };
}
