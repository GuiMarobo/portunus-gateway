export type StoredKeyRejectionReason = 'revoked' | 'expired' | 'tenant_suspended';

export type AuthenticationRejectionReason =
  'missing' | 'malformed' | 'unknown' | StoredKeyRejectionReason;
