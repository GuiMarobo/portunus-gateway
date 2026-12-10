import type { CatalogPrice, NewCatalogPrice } from './catalog-price';
import type { PriceCatalog } from './price-catalog';

export const PRICE_REPOSITORY = Symbol('PriceRepository');

export interface PriceRepository extends PriceCatalog {
  create(price: NewCatalogPrice): Promise<CatalogPrice>;
  historyInStartOrder(provider: string, model: string): Promise<CatalogPrice[]>;
}
