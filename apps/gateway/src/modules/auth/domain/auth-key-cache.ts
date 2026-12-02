import type { ApiKeyCredential } from './api-key-credential';

export const AUTH_KEY_CACHE = Symbol('AuthKeyCache');

export type CachedKeyLookup =
  { readonly kind: 'known'; readonly credential: ApiKeyCredential } | { readonly kind: 'unknown' };

export interface AuthKeyCache {
  lookup(keyHash: Buffer): Promise<CachedKeyLookup | undefined>;
  remember(keyHash: Buffer, entry: CachedKeyLookup, ttlSeconds: number): Promise<void>;
  forget(keyHash: Buffer): Promise<void>;
}
