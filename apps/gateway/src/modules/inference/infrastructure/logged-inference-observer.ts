import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import type {
  CompletedInference,
  FailedProviderCall,
  InferenceObserver,
} from '../domain/inference-observer';

const INFERENCE_COMPLETED_MESSAGE = 'inference completed';
const PROVIDER_CALL_FAILED_MESSAGE = 'provider call failed';

@Injectable()
export class LoggedInferenceObserver implements InferenceObserver {
  constructor(
    @InjectPinoLogger(LoggedInferenceObserver.name) private readonly logger: PinoLogger,
  ) {}

  completed(inference: CompletedInference): void {
    this.logger.info(
      {
        alias: inference.alias,
        provider: inference.provider,
        model: inference.model,
        status: HttpStatus.OK,
        duration_ms: inference.durationMs,
        prompt_tokens: inference.promptTokens,
        completion_tokens: inference.completionTokens,
        provider_request_id: inference.providerRequestId,
      },
      INFERENCE_COMPLETED_MESSAGE,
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
