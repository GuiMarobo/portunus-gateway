import type { CatalogProvider } from './catalog-provider';

export const PROVIDER_CATALOG = Symbol('ProviderCatalog');

export interface ProviderCatalog {
  list(): Promise<CatalogProvider[]>;
}
