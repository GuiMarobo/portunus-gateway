import type { ProviderFailureKind } from '../../providers/domain/provider.error';

export const INFERENCE_OBSERVER = Symbol('InferenceObserver');

export interface CompletedInference {
  readonly alias: string;
  readonly provider: string;
  readonly model: string;
  readonly durationMs: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly providerRequestId: string | undefined;
}

export interface FailedProviderCall {
  readonly alias: string;
  readonly durationMs: number;
  readonly failureKind: ProviderFailureKind;
  readonly providerStatus: number | undefined;
  readonly providerErrorCode: string | undefined;
}

export interface InferenceObserver {
  completed(inference: CompletedInference): void;
  providerFailed(failure: FailedProviderCall): void;
}
