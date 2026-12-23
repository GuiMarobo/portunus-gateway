import type { CatalogProvider } from '../domain/catalog-provider';
import type { ProviderCatalog } from '../domain/provider-catalog';
import type { ProviderRegistry } from '../domain/provider-registry';

export interface ListedProvider extends CatalogProvider {
  readonly configured: boolean;
}

export class ListProvidersUseCase {
  constructor(
    private readonly catalog: ProviderCatalog,
    private readonly registry: ProviderRegistry,
  ) {}

  async execute(): Promise<ListedProvider[]> {
    const providers = await this.catalog.list();
    return providers.map((provider) => ({
      ...provider,
      configured: this.registry.isConfigured(provider.slug),
    }));
  }
}
