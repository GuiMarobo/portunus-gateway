import { bearerTokenOf } from '../../../bearer-token';
import { type ApiKeyCredential, rejectionOf } from '../domain/api-key-credential';
import type { ApiKeyCredentialRepository } from '../domain/api-key-credential.repository';
import type { AuthKeyCache, CachedKeyLookup } from '../domain/auth-key-cache';
import type { AuthenticatedTenant } from '../domain/authenticated-tenant';
import type { AuthenticationRejectionReason } from '../domain/authentication-rejection';
import type { Clock } from '../../../shared/domain/clock';
import type { LastUsedRecorder } from '../domain/last-used-recorder';
import { PlaintextApiKey } from '../domain/plaintext-api-key';
import { positiveCacheTtlSeconds } from '../domain/positive-cache-ttl';
import type { PendingWrites } from './pending-writes';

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

export interface AuthKeyCacheTtls {
  readonly positiveSeconds: number;
  readonly negativeSeconds: number;
}

export type CacheFailureHandler = (error: unknown) => void;

type CacheLookupOutcome =
  | { readonly outcome: 'hit'; readonly entry: CachedKeyLookup }
  | { readonly outcome: 'miss' }
  | { readonly outcome: 'unavailable' };

export class AuthenticateApiKeyUseCase {
  constructor(
    private readonly credentials: ApiKeyCredentialRepository,
    private readonly cache: AuthKeyCache,
    private readonly clock: Clock,
    private readonly ttls: AuthKeyCacheTtls,
    private readonly lastUsed: LastUsedRecorder,
    private readonly pendingWrites: PendingWrites,
    private readonly onCacheFailure: CacheFailureHandler,
  ) {}

  async execute(authorization: string | undefined): Promise<AuthenticationResult> {
    if (authorization === undefined) {
      return rejection('missing');
    }
    const presentedKey = parsePresentedKey(authorization);
    if (presentedKey === undefined) {
      return rejection('malformed');
    }
    const now = this.clock.now();
    const credential = await this.credentialFor(presentedKey.hash(), now);
    if (credential === undefined) {
      return rejection('unknown', presentedKey.prefix);
    }
    const reason = rejectionOf(credential, now);
    if (reason !== undefined) {
      return rejection(reason, credential.keyPrefix);
    }
    const { tenantId, apiKeyId, keyPrefix } = credential;
    this.pendingWrites.track(() => this.lastUsed.record(tenantId, apiKeyId));
    return { authenticated: true, tenant: { tenantId, apiKeyId, keyPrefix } };
  }

  private async credentialFor(keyHash: Buffer, now: Date): Promise<ApiKeyCredential | undefined> {
    const cached = await this.lookupCached(keyHash);
    if (cached.outcome === 'hit') {
      return cached.entry.kind === 'known' ? cached.entry.credential : undefined;
    }
    const stored = await this.credentials.findByKeyHash(keyHash);
    if (cached.outcome === 'miss') {
      await this.rememberStored(keyHash, stored, now).catch(this.onCacheFailure);
    }
    return stored;
  }

  private async lookupCached(keyHash: Buffer): Promise<CacheLookupOutcome> {
    try {
      const entry = await this.cache.lookup(keyHash);
      return entry === undefined ? { outcome: 'miss' } : { outcome: 'hit', entry };
    } catch (error) {
      this.onCacheFailure(error);
      return { outcome: 'unavailable' };
    }
  }

  private async rememberStored(
    keyHash: Buffer,
    stored: ApiKeyCredential | undefined,
    now: Date,
  ): Promise<void> {
    if (stored === undefined) {
      await this.cache.remember(keyHash, { kind: 'unknown' }, this.ttls.negativeSeconds);
      return;
    }
    if (rejectionOf(stored, now) !== undefined) {
      return;
    }
    await this.cache.remember(
      keyHash,
      { kind: 'known', credential: stored },
      positiveCacheTtlSeconds(stored.expiresAt, now, this.ttls.positiveSeconds),
    );
  }
}
