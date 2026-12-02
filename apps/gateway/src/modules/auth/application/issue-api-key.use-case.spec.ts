import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { InMemoryAuthKeyCache } from '../../../testing/in-memory-auth-key-cache';
import type { ApiKey } from '../domain/api-key';
import type { ApiKeyRepository, NewApiKey } from '../domain/api-key.repository';
import { PlaintextApiKey } from '../domain/plaintext-api-key';
import type { RandomSource } from '../../../shared/domain/random-source';
import { IssueApiKeyUseCase } from './issue-api-key.use-case';

const NOW = new Date('2026-11-29T12:00:00.000Z');
const fixedClock = { now: () => NOW };
const TENANT_ID = '0199a000-0000-7000-8000-000000000002';
const repeatedBytes: RandomSource = { bytes: (size) => new Uint8Array(size).fill(7) };
const REDIS_DOWN = new Error('connect ECONNREFUSED 127.0.0.1:6379');

class UnforgettingCache extends InMemoryAuthKeyCache {
  override forget(): Promise<void> {
    return Promise.reject(REDIS_DOWN);
  }
}

class InMemoryApiKeys implements ApiKeyRepository {
  create(tenantId: string, apiKey: NewApiKey): Promise<ApiKey> {
    return Promise.resolve({
      id: '0199a000-0000-7000-8000-000000000001',
      tenantId,
      keyPrefix: apiKey.keyPrefix,
      name: apiKey.name,
      expiresAt: apiKey.expiresAt,
      revokedAt: null,
      lastUsedAt: null,
      createdAt: NOW,
    });
  }

  listByTenant(): Promise<ApiKey[]> {
    return Promise.resolve([]);
  }

  revoke(): Promise<undefined> {
    return Promise.resolve(undefined);
  }
}

describe('IssueApiKeyUseCase', () => {
  it('forgets whatever the auth cache remembered about the issued key', async () => {
    const keyToBeIssued = PlaintextApiKey.generate(repeatedBytes).value;
    const keyHash = createHash('sha256').update(keyToBeIssued).digest();
    const cache = new InMemoryAuthKeyCache();
    await cache.remember(keyHash, { kind: 'unknown' }, 10);
    const issue = new IssueApiKeyUseCase(new InMemoryApiKeys(), cache, repeatedBytes, fixedClock);

    const issued = await issue.execute(TENANT_ID, { name: null, expiresAt: null });

    expect(issued.plaintext.value).toBe(keyToBeIssued);
    expect(cache.entryFor(keyHash)).toBeUndefined();
  });

  it('still hands out the stored key when the auth cache cannot forget it, reporting why', async () => {
    const keyToBeIssued = PlaintextApiKey.generate(repeatedBytes).value;
    const issue = new IssueApiKeyUseCase(
      new InMemoryApiKeys(),
      new UnforgettingCache(),
      repeatedBytes,
      fixedClock,
    );

    const issued = await issue.execute(TENANT_ID, { name: null, expiresAt: null });

    expect(issued).toMatchObject({
      apiKey: { tenantId: TENANT_ID },
      cacheForgotten: false,
      cause: REDIS_DOWN,
    });
    expect(issued.plaintext.value).toBe(keyToBeIssued);
  });
});
