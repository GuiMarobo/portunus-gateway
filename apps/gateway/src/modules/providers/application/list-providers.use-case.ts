import type { CatalogProvider } from '../domain/catalog-provider';
import type { ProviderCatalog } from '../domain/provider-catalog';

export class ListProvidersUseCase {
  constructor(private readonly catalog: ProviderCatalog) {}

  execute(): Promise<CatalogProvider[]> {
    return this.catalog.list();
  }
}
