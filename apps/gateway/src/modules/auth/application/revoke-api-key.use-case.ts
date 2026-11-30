import { ApiKeyNotFoundError } from '../domain/api-key-not-found.error';
import type { ApiKeyRepository, RevokedApiKey } from '../domain/api-key.repository';
import type { AuthKeyCache } from '../domain/auth-key-cache';

export type ApiKeyRevocation =
  | { readonly apiKey: RevokedApiKey; readonly cacheForgotten: true }
  | { readonly apiKey: RevokedApiKey; readonly cacheForgotten: false; readonly cause: unknown };

export class RevokeApiKeyUseCase {
  constructor(
    private readonly apiKeys: ApiKeyRepository,
    private readonly cache: AuthKeyCache,
  ) {}

  async execute(tenantId: string, apiKeyId: string): Promise<ApiKeyRevocation> {
    const apiKey = await this.apiKeys.revoke(tenantId, apiKeyId);
    if (apiKey === undefined) {
      throw new ApiKeyNotFoundError();
    }
    try {
      await this.cache.forget(apiKey.keyHash);
      return { apiKey, cacheForgotten: true };
    } catch (cause) {
      return { apiKey, cacheForgotten: false, cause };
    }
  }
}
