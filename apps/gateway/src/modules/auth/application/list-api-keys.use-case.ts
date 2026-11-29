import type { ApiKey } from '../domain/api-key';
import type { ApiKeyRepository } from '../domain/api-key.repository';

export class ListApiKeysUseCase {
  constructor(private readonly apiKeys: ApiKeyRepository) {}

  execute(tenantId: string): Promise<ApiKey[]> {
    return this.apiKeys.listByTenant(tenantId);
  }
}
