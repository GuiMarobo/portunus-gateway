import { Injectable } from '@nestjs/common';
import { TENANT_STATUSES } from '@portunus/database';
import { z } from 'zod';
import { RedisConnection } from '../../../redis-connection';
import type { AuthKeyCache, CachedKeyLookup } from '../domain/auth-key-cache';

const KEY_NAMESPACE = 'auth:key:';

const timestampSchema = z.iso
  .datetime()
  .transform((timestamp) => new Date(timestamp))
  .nullable();

const cachedKeyLookupSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('known'),
    credential: z.object({
      apiKeyId: z.string(),
      tenantId: z.string(),
      keyPrefix: z.string(),
      expiresAt: timestampSchema,
      revokedAt: timestampSchema,
      tenantStatus: z.enum(TENANT_STATUSES),
    }),
  }),
  z.object({ kind: z.literal('unknown') }),
]);

function cacheKeyOf(keyHash: Buffer): string {
  return `${KEY_NAMESPACE}${keyHash.toString('hex')}`;
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function parseEntry(raw: string): CachedKeyLookup | undefined {
  const parsed = cachedKeyLookupSchema.safeParse(parseJson(raw));
  return parsed.success ? parsed.data : undefined;
}

@Injectable()
export class RedisAuthKeyCache implements AuthKeyCache {
  constructor(private readonly redis: RedisConnection) {}

  async lookup(keyHash: Buffer): Promise<CachedKeyLookup | undefined> {
    const raw = await this.redis.client.get(cacheKeyOf(keyHash));
    return raw === null ? undefined : parseEntry(raw);
  }

  async remember(keyHash: Buffer, entry: CachedKeyLookup, ttlSeconds: number): Promise<void> {
    await this.redis.client.set(cacheKeyOf(keyHash), JSON.stringify(entry), 'EX', ttlSeconds);
  }

  async forget(keyHash: Buffer): Promise<void> {
    await this.redis.client.del(cacheKeyOf(keyHash));
  }
}
