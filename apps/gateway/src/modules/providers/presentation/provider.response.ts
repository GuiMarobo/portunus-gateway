import type { CatalogProvider } from '../domain/catalog-provider';

const LIST_OBJECT = 'list';

export interface ProviderResponse {
  readonly id: string;
  readonly slug: string;
  readonly created_at: string;
}

export interface ProviderListResponse {
  readonly object: typeof LIST_OBJECT;
  readonly data: ProviderResponse[];
}

function toProviderResponse(provider: CatalogProvider): ProviderResponse {
  return { id: provider.id, slug: provider.slug, created_at: provider.createdAt.toISOString() };
}

export function toProviderListResponse(providers: CatalogProvider[]): ProviderListResponse {
  return { object: LIST_OBJECT, data: providers.map(toProviderResponse) };
}
