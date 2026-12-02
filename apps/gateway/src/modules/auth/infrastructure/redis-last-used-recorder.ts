import { Injectable } from '@nestjs/common';
import { and, apiKeys, eq, sql } from '@portunus/database';
import { DatabaseConnection } from '../../../database-connection';
import { GatewayConfig } from '../../../gateway-config';
import { RedisConnection } from '../../../redis-connection';
import type { LastUsedRecorder } from '../domain/last-used-recorder';

const THROTTLE_NAMESPACE = 'auth:last-used:';
const THROTTLE_MARKER = '1';
const NOTHING_RELEASED = 0;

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
    const throttleKey = throttleKeyOf(tenantId, apiKeyId);
    if (!(await this.claimWindow(throttleKey))) {
      return;
    }
    try {
      await this.writeLastUsed(tenantId, apiKeyId);
    } catch (error) {
      await this.releaseWindow(throttleKey);
      throw error;
    }
  }

  private async claimWindow(throttleKey: string): Promise<boolean> {
    const claimed = await this.redis.client.set(
      throttleKey,
      THROTTLE_MARKER,
      'EX',
      this.config.API_KEY_LAST_USED_THROTTLE_SECONDS,
      'NX',
    );
    return claimed !== null;
  }

  private async writeLastUsed(tenantId: string, apiKeyId: string): Promise<void> {
    await this.database.db
      .update(apiKeys)
      .set({ lastUsedAt: sql`now()` })
      .where(and(eq(apiKeys.id, apiKeyId), eq(apiKeys.tenantId, tenantId)));
  }

  private async releaseWindow(throttleKey: string): Promise<void> {
    await this.redis.client.del(throttleKey).catch(() => NOTHING_RELEASED);
  }
}
