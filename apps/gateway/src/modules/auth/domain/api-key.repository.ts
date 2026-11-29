import type { ApiKey } from './api-key';

export const API_KEY_REPOSITORY = Symbol('ApiKeyRepository');

export interface NewApiKey {
  readonly keyHash: Buffer;
  readonly keyPrefix: string;
  readonly name: string | null;
  readonly expiresAt: Date | null;
}

export interface ApiKeyRepository {
  create(tenantId: string, apiKey: NewApiKey): Promise<ApiKey>;
  listByTenant(tenantId: string): Promise<ApiKey[]>;
}
