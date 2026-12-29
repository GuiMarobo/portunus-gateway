import type { Money } from '../../pricing/domain/money';
import type { ProviderFailureKind } from '../../providers/domain/provider.error';
import type { InferenceOperation } from './inference-context';

export const INFERENCE_OBSERVER = Symbol('InferenceObserver');

export interface CompletedInference {
  readonly operation: InferenceOperation;
  readonly alias: string;
  readonly provider: string;
  readonly model: string;
  readonly durationMs: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly providerRequestId: string | undefined;
  readonly cost: Money | undefined;
}

export interface FailedProviderCall {
  readonly alias: string;
  readonly durationMs: number;
  readonly failureKind: ProviderFailureKind;
  readonly providerStatus: number | undefined;
  readonly providerErrorCode: string | undefined;
}

export interface CancelledInference {
  readonly operation: InferenceOperation;
  readonly alias: string;
  readonly durationMs: number;
}

export interface UnpricedModel {
  readonly provider: string;
  readonly model: string;
}

export interface InferenceObserver {
  completed(inference: CompletedInference): void;
  providerFailed(failure: FailedProviderCall): void;
  cancelled(cancellation: CancelledInference): void;
  priceMissing(model: UnpricedModel): void;
  priceLookupFailed(model: UnpricedModel): void;
}
