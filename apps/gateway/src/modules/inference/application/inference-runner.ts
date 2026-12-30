import type { Clock } from '../../../shared/domain/clock';
import type { MonotonicClock } from '../../../shared/domain/monotonic-clock';
import { ProviderStatusError } from '../../providers/domain/provider-status.error';
import { ProviderError } from '../../providers/domain/provider.error';
import type { ChatStreamEnd, ChatStreamEvent } from '../domain/chat-stream';
import {
  type ChatStreamAnswer,
  type InferenceAnswer,
  providerRequestIdOf,
  tokenUsageOf,
} from '../domain/inference-answer';
import { InferenceCancelledError } from '../domain/inference-cancelled.error';
import type { InferenceContext, InferenceInput } from '../domain/inference-context';
import type { FailedProviderCall, InferenceObserver } from '../domain/inference-observer';
import type { InferencePipeline } from './inference-pipeline';
import { PipelineAssemblyError } from './pipeline-assembly.error';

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
      return { ...answer, events: this.observedEvents(answer, context, startedAtMs) };
    }
    const { promptTokens, completionTokens } = tokenUsageOf(answer);
    this.observer.completed({
      stream: false,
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
        const deliveredChunks = context.request.operation === 'chat-stream' ? 0 : undefined;
        this.reportCancellation(context, startedAtMs, deliveredChunks);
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

  private reportCancellation(
    context: InferenceContext,
    startedAtMs: number,
    deliveredChunks: number | undefined,
  ): void {
    this.observer.cancelled({
      operation: context.request.operation,
      alias: context.request.model,
      durationMs: this.elapsedMsSince(startedAtMs),
      deliveredChunks,
    });
  }

  private async *observedEvents(
    answer: ChatStreamAnswer,
    context: InferenceContext,
    startedAtMs: number,
  ): AsyncGenerator<ChatStreamEvent, void, undefined> {
    const alias = context.request.model;
    let firstTokenAtMs: number | undefined;
    let end: ChatStreamEnd | undefined;
    let deliveredChunks = 0;
    let settled = false;
    try {
      for await (const event of answer.events) {
        if (event.kind === 'content-delta') {
          firstTokenAtMs ??= this.monotonicClock.nowMs();
        } else {
          end = event;
        }
        yield event;
        deliveredChunks += 1;
      }
      settled = true;
    } catch (error) {
      settled = true;
      if (context.signal.aborted) {
        this.reportCancellation(context, startedAtMs, deliveredChunks);
        throw new InferenceCancelledError();
      }
      if (error instanceof ProviderError) {
        this.observer.streamFailed({
          operation: answer.operation,
          alias,
          provider: answer.target.provider,
          model: answer.target.model,
          failureKind: error.kind,
          durationMs: this.elapsedMsSince(startedAtMs),
          deliveredChunks,
          providerRequestId: answer.providerRequestId,
        });
      }
      throw error;
    } finally {
      if (!settled && context.signal.aborted) {
        this.reportCancellation(context, startedAtMs, deliveredChunks);
      }
    }
    if (end === undefined) {
      throw new PipelineAssemblyError('the stream ended without its terminal event');
    }
    if (end.usage === undefined) {
      this.observer.streamUsageMissing({
        provider: answer.target.provider,
        model: answer.target.model,
      });
    }
    this.observer.completed({
      stream: true,
      operation: answer.operation,
      alias,
      provider: answer.target.provider,
      model: answer.target.model,
      durationMs: this.elapsedMsSince(startedAtMs),
      timeToFirstTokenMs: firstTokenAtMs === undefined ? undefined : firstTokenAtMs - startedAtMs,
      promptTokens: end.usage?.promptTokens,
      completionTokens: end.usage?.completionTokens,
      providerRequestId: answer.providerRequestId,
      cost: end.cost,
    });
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
