import type { TenantStatus } from '../../tenants/domain/tenant';
import { isAcceptableExpiration } from './api-key-expiration';
import type { StoredKeyRejectionReason } from './authentication-rejection';

export interface ApiKeyCredential {
  readonly apiKeyId: string;
  readonly tenantId: string;
  readonly keyPrefix: string;
  readonly expiresAt: Date | null;
  readonly revokedAt: Date | null;
  readonly tenantStatus: TenantStatus;
}

export function rejectionOf(
  credential: ApiKeyCredential,
  now: Date,
): StoredKeyRejectionReason | undefined {
  if (credential.revokedAt !== null) {
    return 'revoked';
  }
  if (!isAcceptableExpiration(credential.expiresAt, now)) {
    return 'expired';
  }
  if (credential.tenantStatus !== 'active') {
    return 'tenant_suspended';
  }
  return undefined;
}
