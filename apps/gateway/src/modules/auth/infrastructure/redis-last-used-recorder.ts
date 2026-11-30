import { Injectable } from '@nestjs/common';
import { and, apiKeys, eq, sql } from '@portunus/database';
import { DatabaseConnection } from '../../../database-connection';
import { GatewayConfig } from '../../../gateway-config';
import { RedisConnection } from '../../../redis-connection';
import type { LastUsedRecorder } from '../domain/last-used-recorder';

const THROTTLE_NAMESPACE = 'auth:last-used:';
const THROTTLE_MARKER = '1';

function throttleKeyOf(tenantId: string, apiKeyId: string): string {
  return `${THROTTLE_NAMESPACE}${tenantId}:${apiKeyId}`;
}

@Injectable()
export class RedisLastUsedRecorder implements LastUsedRecorder {
  constructor(
    private readonly redis: RedisConnection,
    private readonly database: DatabaseConnection,
    private readonly config: GatewayConfig,
  ) {}

  async record(tenantId: string, apiKeyId: string): Promise<void> {
    if (!(await this.claimWindow(tenantId, apiKeyId))) {
      return;
    }
    await this.database.db
      .update(apiKeys)
      .set({ lastUsedAt: sql`now()` })
      .where(and(eq(apiKeys.id, apiKeyId), eq(apiKeys.tenantId, tenantId)));
  }

  private async claimWindow(tenantId: string, apiKeyId: string): Promise<boolean> {
    const claimed = await this.redis.client.set(
      throttleKeyOf(tenantId, apiKeyId),
      THROTTLE_MARKER,
      'EX',
      this.config.API_KEY_LAST_USED_THROTTLE_SECONDS,
      'NX',
    );
    return claimed !== null;
  }
}
