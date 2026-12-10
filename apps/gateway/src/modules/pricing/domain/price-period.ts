import type { CatalogPrice } from './catalog-price';

export interface PricePeriod {
  readonly price: CatalogPrice;
  readonly validUntil: Date | null;
}

export function toPricePeriods(historyInStartOrder: readonly CatalogPrice[]): PricePeriod[] {
  return historyInStartOrder.map((price, index) => ({
    price,
    validUntil: historyInStartOrder[index + 1]?.validFrom ?? null,
  }));
}
