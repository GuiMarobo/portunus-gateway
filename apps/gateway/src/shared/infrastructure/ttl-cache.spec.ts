import { describe, expect, it } from 'vitest';
import { SettableMonotonicClock } from '../../testing/settable-monotonic-clock';
import { TtlCache } from './ttl-cache';

const TTL_MS = 30_000;
const MAX_ENTRIES = 100;
const CONCURRENT_LOOKUPS = 10;

class CountingSource<TValue> {
  loads = 0;

  constructor(private readonly value: TValue) {}

  load = (): Promise<TValue> => {
    this.loads += 1;
    return Promise.resolve(this.value);
  };
}

function cache<TValue>(clock = new SettableMonotonicClock()): TtlCache<TValue> {
  return new TtlCache<TValue>({ ttlMs: TTL_MS, maxEntries: MAX_ENTRIES, clock });
}

describe('TtlCache', () => {
  it.each<[string, string | undefined, number, number]>([
    ['a found value', 'found', TTL_MS - 1, 1],
    ['a found value', 'found', TTL_MS, 2],
    ['an absence', undefined, TTL_MS - 1, 1],
    ['an absence', undefined, TTL_MS, 2],
  ])(
    'remembers %s for the TTL: %i ms later the source was read %i time(s)',
    async (_case, value, elapsedMs, expectedLoads) => {
      const clock = new SettableMonotonicClock();
      const ttlCache = cache<string | undefined>(clock);
      const source = new CountingSource(value);

      await ttlCache.getOrLoad('fast', source.load);
      clock.advanceMs(elapsedMs);
      const second = await ttlCache.getOrLoad('fast', source.load);

      expect(second).toBe(value);
      expect(source.loads).toBe(expectedLoads);
    },
  );

  it('reads the source again right after the key is invalidated, still within the TTL', async () => {
    const ttlCache = cache<string>();
    const source = new CountingSource('found');

    await ttlCache.getOrLoad('fast', source.load);
    ttlCache.invalidate('fast');
    await ttlCache.getOrLoad('fast', source.load);

    expect(source.loads).toBe(2);
  });

  it('reads the source once when many lookups of an expired key arrive together', async () => {
    const ttlCache = cache<string>();
    const source = new CountingSource('found');

    const values = await Promise.all(
      Array.from({ length: CONCURRENT_LOOKUPS }, () => ttlCache.getOrLoad('fast', source.load)),
    );

    expect(values).toEqual(Array.from({ length: CONCURRENT_LOOKUPS }, () => 'found'));
    expect(source.loads).toBe(1);
  });

  it('lets a failed read reach the caller and remembers nothing, so the next lookup reads again', async () => {
    const ttlCache = cache<string>();
    const outage = new Error('database unavailable');
    const failing = (): Promise<string> => Promise.reject(outage);
    const source = new CountingSource('found');

    await expect(ttlCache.getOrLoad('fast', failing)).rejects.toBe(outage);
    const value = await ttlCache.getOrLoad('fast', source.load);

    expect(value).toBe('found');
    expect(source.loads).toBe(1);
  });

  it('drops the least recently used key when a new key would go beyond the maximum entries', async () => {
    const ttlCache = new TtlCache<string>({
      ttlMs: TTL_MS,
      maxEntries: 2,
      clock: new SettableMonotonicClock(),
    });
    const sources = {
      fast: new CountingSource('fast'),
      smart: new CountingSource('smart'),
      cheap: new CountingSource('cheap'),
    };

    await ttlCache.getOrLoad('fast', sources.fast.load);
    await ttlCache.getOrLoad('smart', sources.smart.load);
    await ttlCache.getOrLoad('fast', sources.fast.load);
    await ttlCache.getOrLoad('cheap', sources.cheap.load);
    await ttlCache.getOrLoad('fast', sources.fast.load);
    await ttlCache.getOrLoad('smart', sources.smart.load);

    expect({ fast: sources.fast.loads, smart: sources.smart.loads }).toEqual({ fast: 1, smart: 2 });
  });
});
