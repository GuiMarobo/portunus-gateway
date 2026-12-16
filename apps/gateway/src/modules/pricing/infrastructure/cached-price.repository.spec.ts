import { describe, expect, it } from 'vitest';
import { SettableMonotonicClock } from '../../../testing/settable-monotonic-clock';
import { TtlCache } from '../../../shared/infrastructure/ttl-cache';
import type { CatalogPrice, NewCatalogPrice } from '../domain/catalog-price';
import { findEffectivePrice } from '../domain/effective-price';
import type { ModelPrice } from '../domain/model-price';
import { Money } from '../domain/money';
import type { PriceRepository } from '../domain/price.repository';
import { CachedPriceRepository } from './cached-price.repository';

const TTL_MS = 30_000;
const MAX_ENTRIES = 100;
const REGISTERED_AT = new Date('2026-12-02T10:00:00.000Z');
const SCHEDULED_START = new Date('2026-12-02T10:01:00.000Z');
const CACHE_FILLED_AFTER_MS = 40_000;

function priceOf(inputMicroUsd: bigint, validFrom: Date): NewCatalogPrice {
  return {
    provider: 'mock',
    model: 'mock-small',
    inputPerMillionTokens: Money.ofMicroUsd(inputMicroUsd),
    outputPerMillionTokens: Money.ofMicroUsd(inputMicroUsd),
    validFrom,
  };
}

const CURRENT_PRICE = priceOf(1_000_000n, new Date('2026-12-01T00:00:00.000Z'));
const SCHEDULED_PRICE = priceOf(3_000_000n, SCHEDULED_START);
const LOST_ACKNOWLEDGEMENT = new Error('connection lost after the commit');

class InMemoryPriceRepository implements PriceRepository {
  historyReads = 0;
  losesAcknowledgements = false;
  private readonly prices: CatalogPrice[] = [];

  create(price: NewCatalogPrice): Promise<CatalogPrice> {
    const created = { ...price, id: String(this.prices.length), createdAt: REGISTERED_AT };
    this.prices.push(created);
    return this.losesAcknowledgements
      ? Promise.reject(LOST_ACKNOWLEDGEMENT)
      : Promise.resolve(created);
  }

  historyInStartOrder(provider: string, model: string): Promise<CatalogPrice[]> {
    return Promise.resolve(
      this.prices.filter((price) => price.provider === provider && price.model === model),
    );
  }

  historyOf(provider: string, model: string): Promise<readonly ModelPrice[]> {
    this.historyReads += 1;
    return this.historyInStartOrder(provider, model);
  }
}

function cachedOver(
  database: InMemoryPriceRepository,
  clock = new SettableMonotonicClock(),
): CachedPriceRepository {
  const cache = new TtlCache<readonly ModelPrice[]>({
    ttlMs: TTL_MS,
    maxEntries: MAX_ENTRIES,
    clock,
  });
  return new CachedPriceRepository(database, cache);
}

function inputMicroUsdAt(history: readonly ModelPrice[], at: Date): bigint | undefined {
  return findEffectivePrice(history, at)?.inputPerMillionTokens.microUsd;
}

describe('CachedPriceRepository', () => {
  it('includes a price registered through it in the next history lookup, within the TTL', async () => {
    const database = new InMemoryPriceRepository();
    const prices = cachedOver(database);
    await database.create(CURRENT_PRICE);

    await prices.historyOf('mock', 'mock-small');
    await prices.create(SCHEDULED_PRICE);

    expect(await prices.historyOf('mock', 'mock-small')).toHaveLength(2);
  });

  it('includes a price whose registration committed but lost its acknowledgement in the next history lookup', async () => {
    const database = new InMemoryPriceRepository();
    const prices = cachedOver(database);
    await database.create(CURRENT_PRICE);

    await prices.historyOf('mock', 'mock-small');
    database.losesAcknowledgements = true;
    await expect(prices.create(SCHEDULED_PRICE)).rejects.toBe(LOST_ACKNOWLEDGEMENT);

    expect(await prices.historyOf('mock', 'mock-small')).toHaveLength(2);
  });

  it('starts charging a price scheduled further ahead than the TTL at its exact start, from the cached history', async () => {
    const database = new InMemoryPriceRepository();
    const clock = new SettableMonotonicClock();
    const prices = cachedOver(database, clock);
    await database.create(CURRENT_PRICE);
    await database.create(SCHEDULED_PRICE);

    clock.advanceMs(CACHE_FILLED_AFTER_MS);
    await prices.historyOf('mock', 'mock-small');
    clock.advanceMs(SCHEDULED_START.getTime() - REGISTERED_AT.getTime() - CACHE_FILLED_AFTER_MS);
    const history = await prices.historyOf('mock', 'mock-small');

    expect(inputMicroUsdAt(history, new Date(SCHEDULED_START.getTime() - 1))).toBe(1_000_000n);
    expect(inputMicroUsdAt(history, SCHEDULED_START)).toBe(3_000_000n);
    expect(database.historyReads).toBe(1);
  });
});
