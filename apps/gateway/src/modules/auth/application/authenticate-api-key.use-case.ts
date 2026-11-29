import { bearerTokenOf } from '../../../bearer-token';
import { rejectionOf } from '../domain/api-key-credential';
import type { ApiKeyCredentialRepository } from '../domain/api-key-credential.repository';
import type { AuthenticatedTenant } from '../domain/authenticated-tenant';
import type { AuthenticationRejectionReason } from '../domain/authentication-rejection';
import type { Clock } from '../domain/clock';
import { PlaintextApiKey } from '../domain/plaintext-api-key';

export type AuthenticationResult =
  | { readonly authenticated: true; readonly tenant: AuthenticatedTenant }
  | {
      readonly authenticated: false;
      readonly reason: AuthenticationRejectionReason;
      readonly keyPrefix: string | null;
    };

function rejection(
  reason: AuthenticationRejectionReason,
  keyPrefix: string | null = null,
): AuthenticationResult {
  return { authenticated: false, reason, keyPrefix };
}

function parsePresentedKey(authorization: string): PlaintextApiKey | undefined {
  const token = bearerTokenOf(authorization);
  return token === undefined ? undefined : PlaintextApiKey.parse(token);
}

export class AuthenticateApiKeyUseCase {
  constructor(
    private readonly credentials: ApiKeyCredentialRepository,
    private readonly clock: Clock,
  ) {}

  async execute(authorization: string | undefined): Promise<AuthenticationResult> {
    if (authorization === undefined) {
      return rejection('missing');
    }
    const presentedKey = parsePresentedKey(authorization);
    if (presentedKey === undefined) {
      return rejection('malformed');
    }
    const credential = await this.credentials.findByKeyHash(presentedKey.hash());
    if (credential === undefined) {
      return rejection('unknown', presentedKey.prefix);
    }
    const reason = rejectionOf(credential, this.clock.now());
    if (reason !== undefined) {
      return rejection(reason, credential.keyPrefix);
    }
    const { tenantId, apiKeyId, keyPrefix } = credential;
    return { authenticated: true, tenant: { tenantId, apiKeyId, keyPrefix } };
  }
}
