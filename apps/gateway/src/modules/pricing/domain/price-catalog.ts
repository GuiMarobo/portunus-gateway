import type { ModelPrice } from './model-price';

export const PRICE_CATALOG = Symbol('PriceCatalog');

export interface PriceCatalog {
  historyOf(provider: string, model: string): Promise<readonly ModelPrice[]>;
}
