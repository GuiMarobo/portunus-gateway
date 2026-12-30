import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import type {
  CancelledInference,
  CompletedInference,
  FailedProviderCall,
  FailedStream,
  InferenceObserver,
  UnpricedModel,
} from '../domain/inference-observer';
import type { Money } from '../../pricing/domain/money';

const INFERENCE_COMPLETED_MESSAGE = 'inference completed';
const PROVIDER_CALL_FAILED_MESSAGE = 'provider call failed';
const INFERENCE_STREAM_FAILED_MESSAGE = 'inference stream failed';
const INFERENCE_CANCELLED_MESSAGE = 'inference cancelled';
const PRICE_MISSING_MESSAGE = 'model price missing';
const PRICE_LOOKUP_FAILED_MESSAGE = 'model price lookup failed';
const STREAM_USAGE_MISSING_MESSAGE = 'stream usage missing';

function toLoggedMicroUsd(cost: Money | undefined): number | null {
  return cost === undefined ? null : Number(cost.microUsd);
}

@Injectable()
export class LoggedInferenceObserver implements InferenceObserver {
  constructor(
    @InjectPinoLogger(LoggedInferenceObserver.name) private readonly logger: PinoLogger,
  ) {}

  completed(inference: CompletedInference): void {
    this.logger.info(
      {
        operation: inference.operation,
        alias: inference.alias,
        provider: inference.provider,
        model: inference.model,
        status: HttpStatus.OK,
        stream: inference.stream,
        duration_ms: inference.durationMs,
        ...(inference.stream
          ? { time_to_first_token_ms: inference.timeToFirstTokenMs ?? null }
          : {}),
        prompt_tokens: inference.promptTokens ?? null,
        completion_tokens: inference.completionTokens ?? null,
        provider_request_id: inference.providerRequestId,
        cost_micro_usd: toLoggedMicroUsd(inference.cost),
      },
      INFERENCE_COMPLETED_MESSAGE,
    );
  }

  streamFailed(failure: FailedStream): void {
    this.logger.error(
      {
        operation: failure.operation,
        alias: failure.alias,
        provider: failure.provider,
        model: failure.model,
        failure_kind: failure.failureKind,
        duration_ms: failure.durationMs,
        delivered_chunks: failure.deliveredChunks,
        provider_request_id: failure.providerRequestId,
      },
      INFERENCE_STREAM_FAILED_MESSAGE,
    );
  }

  cancelled(cancellation: CancelledInference): void {
    this.logger.info(
      {
        operation: cancellation.operation,
        alias: cancellation.alias,
        duration_ms: cancellation.durationMs,
        ...(cancellation.deliveredChunks === undefined
          ? {}
          : { delivered_chunks: cancellation.deliveredChunks }),
      },
      INFERENCE_CANCELLED_MESSAGE,
    );
  }

  priceMissing(model: UnpricedModel): void {
    this.logger.warn({ provider: model.provider, model: model.model }, PRICE_MISSING_MESSAGE);
  }

  priceLookupFailed(model: UnpricedModel): void {
    this.logger.warn({ provider: model.provider, model: model.model }, PRICE_LOOKUP_FAILED_MESSAGE);
  }

  streamUsageMissing(model: UnpricedModel): void {
    this.logger.warn(
      { provider: model.provider, model: model.model },
      STREAM_USAGE_MISSING_MESSAGE,
    );
  }

  providerFailed(failure: FailedProviderCall): void {
    this.logger.warn(
      {
        alias: failure.alias,
        failure_kind: failure.failureKind,
        provider_status: failure.providerStatus,
        provider_error_code: failure.providerErrorCode,
        duration_ms: failure.durationMs,
      },
      PROVIDER_CALL_FAILED_MESSAGE,
    );
  }
}
