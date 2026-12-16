import { PerformanceMonotonicClock } from './performance-monotonic-clock';
import { TtlCache } from './ttl-cache';

const MILLISECONDS_PER_SECOND = 1_000;
const CATALOG_CACHE_MAX_ENTRIES = 10_000;

export function catalogCache<TValue>(ttlSeconds: number): TtlCache<TValue> {
  return new TtlCache<TValue>({
    ttlMs: ttlSeconds * MILLISECONDS_PER_SECOND,
    maxEntries: CATALOG_CACHE_MAX_ENTRIES,
    clock: new PerformanceMonotonicClock(),
  });
}
