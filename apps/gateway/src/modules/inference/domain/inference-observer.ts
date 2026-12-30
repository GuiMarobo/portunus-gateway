import type { Money } from '../../pricing/domain/money';
import type { ProviderFailureKind } from '../../providers/domain/provider.error';
import type { InferenceOperation } from './inference-context';

export const INFERENCE_OBSERVER = Symbol('InferenceObserver');

interface ServedInference {
  readonly operation: InferenceOperation;
  readonly alias: string;
  readonly provider: string;
  readonly model: string;
  readonly durationMs: number;
  readonly providerRequestId: string | undefined;
  readonly cost: Money | undefined;
}

export interface CompletedSynchronousInference extends ServedInference {
  readonly stream: false;
  readonly promptTokens: number;
  readonly completionTokens: number;
}

export interface CompletedStreamedInference extends ServedInference {
  readonly stream: true;
  readonly timeToFirstTokenMs: number | undefined;
  readonly promptTokens: number | undefined;
  readonly completionTokens: number | undefined;
}

export type CompletedInference = CompletedSynchronousInference | CompletedStreamedInference;

export interface FailedProviderCall {
  readonly alias: string;
  readonly durationMs: number;
  readonly failureKind: ProviderFailureKind;
  readonly providerStatus: number | undefined;
  readonly providerErrorCode: string | undefined;
}

export interface FailedStream {
  readonly operation: InferenceOperation;
  readonly alias: string;
  readonly provider: string;
  readonly model: string;
  readonly failureKind: ProviderFailureKind;
  readonly durationMs: number;
  readonly deliveredChunks: number;
  readonly providerRequestId: string | undefined;
}

export interface CancelledInference {
  readonly operation: InferenceOperation;
  readonly alias: string;
  readonly durationMs: number;
  readonly deliveredChunks: number | undefined;
}

export interface UnpricedModel {
  readonly provider: string;
  readonly model: string;
}

export interface InferenceObserver {
  completed(inference: CompletedInference): void;
  providerFailed(failure: FailedProviderCall): void;
  streamFailed(failure: FailedStream): void;
  cancelled(cancellation: CancelledInference): void;
  priceMissing(model: UnpricedModel): void;
  priceLookupFailed(model: UnpricedModel): void;
  streamUsageMissing(model: UnpricedModel): void;
}
