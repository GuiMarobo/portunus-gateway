import type { IssuedApiKey } from '../application/issue-api-key.use-case';
import type { ApiKey } from '../domain/api-key';

const LIST_OBJECT = 'list';

export interface ApiKeyResponse {
  readonly id: string;
  readonly key_prefix: string;
  readonly name: string | null;
  readonly created_at: string;
  readonly expires_at: string | null;
  readonly revoked_at: string | null;
  readonly last_used_at: string | null;
}

export interface ApiKeyListResponse {
  readonly object: typeof LIST_OBJECT;
  readonly data: ApiKeyResponse[];
}

export interface IssuedApiKeyResponse {
  readonly id: string;
  readonly key: string;
  readonly key_prefix: string;
  readonly name: string | null;
  readonly expires_at: string | null;
  readonly created_at: string;
}

export function toIssuedApiKeyResponse({ apiKey, plaintext }: IssuedApiKey): IssuedApiKeyResponse {
  return {
    id: apiKey.id,
    key: plaintext.value,
    key_prefix: apiKey.keyPrefix,
    name: apiKey.name,
    expires_at: toIsoOrNull(apiKey.expiresAt),
    created_at: apiKey.createdAt.toISOString(),
  };
}

function toIsoOrNull(date: Date | null): string | null {
  return date?.toISOString() ?? null;
}

function toApiKeyResponse(apiKey: ApiKey): ApiKeyResponse {
  return {
    id: apiKey.id,
    key_prefix: apiKey.keyPrefix,
    name: apiKey.name,
    created_at: apiKey.createdAt.toISOString(),
    expires_at: toIsoOrNull(apiKey.expiresAt),
    revoked_at: toIsoOrNull(apiKey.revokedAt),
    last_used_at: toIsoOrNull(apiKey.lastUsedAt),
  };
}

export function toApiKeyListResponse(apiKeys: ApiKey[]): ApiKeyListResponse {
  return { object: LIST_OBJECT, data: apiKeys.map(toApiKeyResponse) };
}
