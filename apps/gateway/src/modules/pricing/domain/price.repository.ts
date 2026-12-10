import type { CatalogPrice, NewCatalogPrice } from './catalog-price';

export const PRICE_REPOSITORY = Symbol('PriceRepository');

export interface PriceRepository {
  create(price: NewCatalogPrice): Promise<CatalogPrice>;
  historyInStartOrder(provider: string, model: string): Promise<CatalogPrice[]>;
}
