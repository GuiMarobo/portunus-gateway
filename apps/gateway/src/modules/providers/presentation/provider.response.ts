import type { ListedProvider } from '../application/list-providers.use-case';

const LIST_OBJECT = 'list';

export interface ProviderResponse {
  readonly id: string;
  readonly slug: string;
  readonly configured: boolean;
  readonly created_at: string;
}

export interface ProviderListResponse {
  readonly object: typeof LIST_OBJECT;
  readonly data: ProviderResponse[];
}

function toProviderResponse(provider: ListedProvider): ProviderResponse {
  return {
    id: provider.id,
    slug: provider.slug,
    configured: provider.configured,
    created_at: provider.createdAt.toISOString(),
  };
}

export function toProviderListResponse(providers: ListedProvider[]): ProviderListResponse {
  return { object: LIST_OBJECT, data: providers.map(toProviderResponse) };
}
