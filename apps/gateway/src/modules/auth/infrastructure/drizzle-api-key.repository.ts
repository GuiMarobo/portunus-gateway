import { Injectable } from '@nestjs/common';
import {
  API_KEYS_TENANT_FOREIGN_KEY,
  and,
  apiKeys,
  asc,
  eq,
  isForeignKeyViolation,
  isNull,
  type SQL,
  sql,
  tenants,
} from '@portunus/database';
import { DatabaseConnection } from '../../../database-connection';
import type { ApiKey } from '../domain/api-key';
import type { ApiKeyCredential } from '../domain/api-key-credential';
import type { ApiKeyCredentialRepository } from '../domain/api-key-credential.repository';
import type { ApiKeyRepository, NewApiKey, RevokedApiKey } from '../domain/api-key.repository';
import { TenantNotFoundError } from '../domain/tenant-not-found.error';

const API_KEY_COLUMNS = {
  id: apiKeys.id,
  tenantId: apiKeys.tenantId,
  keyPrefix: apiKeys.keyPrefix,
  name: apiKeys.name,
  expiresAt: apiKeys.expiresAt,
  revokedAt: apiKeys.revokedAt,
  lastUsedAt: apiKeys.lastUsedAt,
  createdAt: apiKeys.createdAt,
};

const REVOKED_API_KEY_COLUMNS = {
  id: apiKeys.id,
  tenantId: apiKeys.tenantId,
  keyPrefix: apiKeys.keyPrefix,
  keyHash: apiKeys.keyHash,
};

@Injectable()
export class DrizzleApiKeyRepository implements ApiKeyRepository, ApiKeyCredentialRepository {
  constructor(private readonly connection: DatabaseConnection) {}

  async create(tenantId: string, apiKey: NewApiKey): Promise<ApiKey> {
    try {
      return await this.insert(tenantId, apiKey);
    } catch (error) {
      if (isForeignKeyViolation(error, API_KEYS_TENANT_FOREIGN_KEY)) {
        throw new TenantNotFoundError();
      }
      throw error;
    }
  }

  async listByTenant(tenantId: string): Promise<ApiKey[]> {
    if (!(await this.tenantExists(tenantId))) {
      throw new TenantNotFoundError();
    }
    return this.connection.db
      .select(API_KEY_COLUMNS)
      .from(apiKeys)
      .where(eq(apiKeys.tenantId, tenantId))
      .orderBy(asc(apiKeys.createdAt), asc(apiKeys.id));
  }

  async revoke(tenantId: string, apiKeyId: string): Promise<RevokedApiKey | undefined> {
    const [revokedNow] = await this.connection.db
      .update(apiKeys)
      .set({ revokedAt: sql`now()` })
      .where(and(this.ownedBy(tenantId, apiKeyId), isNull(apiKeys.revokedAt)))
      .returning(REVOKED_API_KEY_COLUMNS);
    return revokedNow ?? this.findRevoked(tenantId, apiKeyId);
  }

  private async findRevoked(
    tenantId: string,
    apiKeyId: string,
  ): Promise<RevokedApiKey | undefined> {
    const [alreadyRevoked] = await this.connection.db
      .select(REVOKED_API_KEY_COLUMNS)
      .from(apiKeys)
      .where(this.ownedBy(tenantId, apiKeyId));
    return alreadyRevoked;
  }

  private ownedBy(tenantId: string, apiKeyId: string): SQL | undefined {
    return and(eq(apiKeys.id, apiKeyId), eq(apiKeys.tenantId, tenantId));
  }

  async findByKeyHash(keyHash: Buffer): Promise<ApiKeyCredential | undefined> {
    const [found] = await this.connection.db
      .select({
        apiKeyId: apiKeys.id,
        tenantId: apiKeys.tenantId,
        keyPrefix: apiKeys.keyPrefix,
        expiresAt: apiKeys.expiresAt,
        revokedAt: apiKeys.revokedAt,
        tenantStatus: tenants.status,
      })
      .from(apiKeys)
      .innerJoin(tenants, eq(tenants.id, apiKeys.tenantId))
      .where(eq(apiKeys.keyHash, keyHash));
    return found;
  }

  private async tenantExists(tenantId: string): Promise<boolean> {
    const found = await this.connection.db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    return found.length > 0;
  }

  private async insert(tenantId: string, apiKey: NewApiKey): Promise<ApiKey> {
    const [created] = await this.connection.db
      .insert(apiKeys)
      .values({ tenantId, ...apiKey })
      .returning(API_KEY_COLUMNS);
    if (!created) {
      throw new Error('api key insert returned no row');
    }
    return created;
  }
}
