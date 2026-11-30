import type { AuthKeyCache, CachedKeyLookup } from '../modules/auth/domain/auth-key-cache';

export interface CachedEntry {
  readonly entry: CachedKeyLookup;
  readonly ttlSeconds: number;
}

export class InMemoryAuthKeyCache implements AuthKeyCache {
  private readonly entries = new Map<string, CachedEntry>();

  entryFor(keyHash: Buffer): CachedEntry | undefined {
    return this.entries.get(keyHash.toString('hex'));
  }

  lookup(keyHash: Buffer): Promise<CachedKeyLookup | undefined> {
    return Promise.resolve(this.entryFor(keyHash)?.entry);
  }

  remember(keyHash: Buffer, entry: CachedKeyLookup, ttlSeconds: number): Promise<void> {
    this.entries.set(keyHash.toString('hex'), { entry, ttlSeconds });
    return Promise.resolve();
  }

  forget(keyHash: Buffer): Promise<void> {
    this.entries.delete(keyHash.toString('hex'));
    return Promise.resolve();
  }
}
