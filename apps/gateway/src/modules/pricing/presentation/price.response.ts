import type { CatalogPrice } from '../domain/catalog-price';
import type { PricePeriod } from '../domain/price-period';

export interface PriceResponse {
  readonly id: string;
  readonly provider: string;
  readonly model: string;
  readonly input_usd_per_1m: string;
  readonly output_usd_per_1m: string;
  readonly valid_from: string;
  readonly valid_until: string | null;
  readonly created_at: string;
}

export function toPriceResponse(price: CatalogPrice, validUntil: Date | null): PriceResponse {
  return {
    id: price.id,
    provider: price.provider,
    model: price.model,
    input_usd_per_1m: price.inputPerMillionTokens.toDollars(),
    output_usd_per_1m: price.outputPerMillionTokens.toDollars(),
    valid_from: price.validFrom.toISOString(),
    valid_until: validUntil?.toISOString() ?? null,
    created_at: price.createdAt.toISOString(),
  };
}

const LIST_OBJECT = 'list';

export interface PriceListResponse {
  readonly object: typeof LIST_OBJECT;
  readonly data: PriceResponse[];
}

export function toPriceListResponse(periods: readonly PricePeriod[]): PriceListResponse {
  return {
    object: LIST_OBJECT,
    data: periods.map(({ price, validUntil }) => toPriceResponse(price, validUntil)),
  };
}
