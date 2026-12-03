export type ProviderFailureKind = 'timeout' | 'http_status' | 'invalid_response' | 'network';

export abstract class ProviderError extends Error {
  abstract readonly kind: ProviderFailureKind;
}
