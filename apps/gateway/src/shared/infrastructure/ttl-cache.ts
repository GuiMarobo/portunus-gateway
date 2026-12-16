import type { MonotonicClock } from '../domain/monotonic-clock';

export interface TtlCacheOptions {
  readonly ttlMs: number;
  readonly maxEntries: number;
  readonly clock: MonotonicClock;
}

interface CacheEntry<TValue> {
  readonly value: Promise<TValue>;
  readonly expiresAtMs: number;
}

export class TtlCache<TValue> {
  private readonly entries = new Map<string, CacheEntry<TValue>>();

  constructor(private readonly options: TtlCacheOptions) {}

  getOrLoad(key: string, load: () => Promise<TValue>): Promise<TValue> {
    const entry = this.entries.get(key);
    this.entries.delete(key);
    if (entry && !this.hasExpired(entry)) {
      this.entries.set(key, entry);
      return entry.value;
    }
    const value = load();
    const loaded = { value, expiresAtMs: this.options.clock.nowMs() + this.options.ttlMs };
    this.makeRoom();
    this.entries.set(key, loaded);
    value.catch(() => {
      this.forget(key, loaded);
    });
    return value;
  }

  invalidate(key: string): void {
    this.entries.delete(key);
  }

  private makeRoom(): void {
    const leastRecentlyUsed = this.entries.keys().next();
    if (this.entries.size >= this.options.maxEntries && !leastRecentlyUsed.done) {
      this.entries.delete(leastRecentlyUsed.value);
    }
  }

  private forget(key: string, entry: CacheEntry<TValue>): void {
    if (this.entries.get(key) === entry) {
      this.entries.delete(key);
    }
  }

  private hasExpired(entry: CacheEntry<TValue>): boolean {
    return this.options.clock.nowMs() >= entry.expiresAtMs;
  }
}
