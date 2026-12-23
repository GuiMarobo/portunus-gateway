import type { ModelPrice } from './model-price';

export interface NewCatalogPrice extends ModelPrice {
  readonly provider: string;
  readonly model: string;
}

export interface CatalogPrice extends NewCatalogPrice {
  readonly id: string;
  readonly createdAt: Date;
}
