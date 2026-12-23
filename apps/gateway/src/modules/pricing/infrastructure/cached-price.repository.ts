import type { TtlCache } from '../../../shared/infrastructure/ttl-cache';
import type { CatalogPrice, NewCatalogPrice } from '../domain/catalog-price';
import type { ModelPrice } from '../domain/model-price';
import type { PriceRepository } from '../domain/price.repository';

export type PriceHistoryCache = TtlCache<readonly ModelPrice[]>;

export class CachedPriceRepository implements PriceRepository {
  constructor(
    private readonly prices: PriceRepository,
    private readonly cache: PriceHistoryCache,
  ) {}

  historyOf(provider: string, model: string): Promise<readonly ModelPrice[]> {
    return this.cache.getOrLoad(historyKey(provider, model), () =>
      this.prices.historyOf(provider, model),
    );
  }

  async create(price: NewCatalogPrice): Promise<CatalogPrice> {
    try {
      return await this.prices.create(price);
    } finally {
      this.cache.invalidate(historyKey(price.provider, price.model));
    }
  }

  historyInStartOrder(provider: string, model: string): Promise<CatalogPrice[]> {
    return this.prices.historyInStartOrder(provider, model);
  }
}

function historyKey(provider: string, model: string): string {
  return JSON.stringify([provider, model]);
}
