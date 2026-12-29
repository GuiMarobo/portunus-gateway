import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import type {
  CancelledInference,
  CompletedInference,
  FailedProviderCall,
  InferenceObserver,
  UnpricedModel,
} from '../domain/inference-observer';
import type { Money } from '../../pricing/domain/money';

const INFERENCE_COMPLETED_MESSAGE = 'inference completed';
const PROVIDER_CALL_FAILED_MESSAGE = 'provider call failed';
const INFERENCE_CANCELLED_MESSAGE = 'inference cancelled';
const PRICE_MISSING_MESSAGE = 'model price missing';
const PRICE_LOOKUP_FAILED_MESSAGE = 'model price lookup failed';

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
        duration_ms: inference.durationMs,
        prompt_tokens: inference.promptTokens,
        completion_tokens: inference.completionTokens,
        provider_request_id: inference.providerRequestId,
        cost_micro_usd: toLoggedMicroUsd(inference.cost),
      },
      INFERENCE_COMPLETED_MESSAGE,
    );
  }

  cancelled(cancellation: CancelledInference): void {
    this.logger.info(
      {
        operation: cancellation.operation,
        alias: cancellation.alias,
        duration_ms: cancellation.durationMs,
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
