import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ApiKeyCredential } from '../domain/api-key-credential';
import type { ApiKeyCredentialRepository } from '../domain/api-key-credential.repository';
import type { CachedKeyLookup } from '../domain/auth-key-cache';
import type { LastUsedRecorder } from '../domain/last-used-recorder';
import { InMemoryAuthKeyCache } from '../../../testing/in-memory-auth-key-cache';
import { AuthenticateApiKeyUseCase } from './authenticate-api-key.use-case';
import { PendingWrites } from './pending-writes';

const NOW = new Date('2026-11-29T12:00:00.000Z');
const fixedClock = { now: () => NOW };
const STORED_KEY = 'ptn_0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefg';
const UNKNOWN_KEY = 'ptn_zyxwvutsrqponmlkjihgfedcbaZYXWVUTSRQPONMLKJ';
const VALID_CREDENTIAL: ApiKeyCredential = {
  apiKeyId: '0199a000-0000-7000-8000-000000000001',
  tenantId: '0199a000-0000-7000-8000-000000000002',
  keyPrefix: 'ptn_01234567',
  expiresAt: null,
  revokedAt: null,
  tenantStatus: 'active',
};

const CACHE_TTLS = { positiveSeconds: 60, negativeSeconds: 10 };
const SETTLE_CEILING_MS = 50;
const REDIS_DOWN = new Error('connect ECONNREFUSED 127.0.0.1:6379');
const POSTGRES_DOWN = new Error('connect ECONNREFUSED 127.0.0.1:5432');
const STORED_KEY_HASH = createHash('sha256').update(STORED_KEY).digest();
const UNKNOWN_KEY_HASH = createHash('sha256').update(UNKNOWN_KEY).digest();

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

interface RecordedUse {
  readonly tenantId: string;
  readonly apiKeyId: string;
}

class RecordingLastUsed implements LastUsedRecorder {
  readonly recorded: RecordedUse[] = [];

  record(tenantId: string, apiKeyId: string): Promise<void> {
    this.recorded.push({ tenantId, apiKeyId });
    return Promise.resolve();
  }
}

function authenticator(
  credentials: ApiKeyCredentialRepository,
  cache = new InMemoryAuthKeyCache(),
  lastUsed: LastUsedRecorder = new RecordingLastUsed(),
  pendingWrites = new PendingWrites(() => undefined),
  onCacheFailure: (error: unknown) => void = () => undefined,
): AuthenticateApiKeyUseCase {
  return new AuthenticateApiKeyUseCase(
    credentials,
    cache,
    fixedClock,
    CACHE_TTLS,
    lastUsed,
    pendingWrites,
    onCacheFailure,
  );
}

async function caching(entry: CachedKeyLookup): Promise<InMemoryAuthKeyCache> {
  const cache = new InMemoryAuthKeyCache();
  await cache.remember(STORED_KEY_HASH, entry, CACHE_TTLS.positiveSeconds);
  return cache;
}

function storing(credential: ApiKeyCredential): InMemoryApiKeyCredentials {
  return new InMemoryApiKeyCredentials(new Map([[sha256Hex(STORED_KEY), credential]]));
}

const unreachableDatabase: ApiKeyCredentialRepository = {
  findByKeyHash: () => Promise.reject(POSTGRES_DOWN),
};

class UnreachableLookupCache extends InMemoryAuthKeyCache {
  override lookup(): Promise<undefined> {
    return Promise.reject(REDIS_DOWN);
  }
}

class UnwritableCache extends InMemoryAuthKeyCache {
  override remember(): Promise<void> {
    return Promise.reject(REDIS_DOWN);
  }
}

class InMemoryApiKeyCredentials implements ApiKeyCredentialRepository {
  readonly lookups: Buffer[] = [];

  constructor(private readonly byHexHash: ReadonlyMap<string, ApiKeyCredential> = new Map()) {}

  findByKeyHash(keyHash: Buffer): Promise<ApiKeyCredential | undefined> {
    this.lookups.push(keyHash);
    return Promise.resolve(this.byHexHash.get(keyHash.toString('hex')));
  }
}

describe('AuthenticateApiKeyUseCase', () => {
  it.each([
    ['no Authorization header', 'missing', undefined],
    ['a scheme other than Bearer', 'malformed', 'Basic dXNlcjpwYXNz'],
    ['a Bearer token that is not an api key', 'malformed', 'Bearer sk-not-a-portunus-key'],
  ] as const)('rejects %s as %s before any lookup', async (_case, reason, authorization) => {
    const credentials = new InMemoryApiKeyCredentials();
    const authenticate = authenticator(credentials);

    const result = await authenticate.execute(authorization);

    expect(result).toEqual({ authenticated: false, reason, keyPrefix: null });
    expect(credentials.lookups).toEqual([]);
  });

  it('rejects a well-formed key whose hash is not stored as unknown, keeping its prefix', async () => {
    const authenticate = authenticator(storing(VALID_CREDENTIAL));

    const result = await authenticate.execute(`Bearer ${UNKNOWN_KEY}`);

    expect(result).toEqual({ authenticated: false, reason: 'unknown', keyPrefix: 'ptn_zyxwvuts' });
  });

  it.each([
    ['revoked', { revokedAt: new Date('2026-11-28T12:00:00.000Z') }],
    ['expired', { expiresAt: NOW }],
    ['tenant_suspended', { tenantStatus: 'suspended' }],
  ] as const)(
    'rejects a stored key that is %s by the injected clock and does not cache it',
    async (reason, change) => {
      const cache = new InMemoryAuthKeyCache();
      const authenticate = authenticator(storing({ ...VALID_CREDENTIAL, ...change }), cache);

      const result = await authenticate.execute(`Bearer ${STORED_KEY}`);

      expect(result).toEqual({ authenticated: false, reason, keyPrefix: 'ptn_01234567' });
      expect(cache.entryFor(STORED_KEY_HASH)).toBeUndefined();
    },
  );

  it('authenticates a valid stored key as its tenant', async () => {
    const authenticate = authenticator(storing(VALID_CREDENTIAL));

    const result = await authenticate.execute(`Bearer ${STORED_KEY}`);

    expect(result).toEqual({
      authenticated: true,
      tenant: {
        tenantId: '0199a000-0000-7000-8000-000000000002',
        apiKeyId: '0199a000-0000-7000-8000-000000000001',
        keyPrefix: 'ptn_01234567',
      },
    });
  });

  it('authenticates a key cached as valid without reading the database', async () => {
    const credentials = new InMemoryApiKeyCredentials();
    const cache = await caching({ kind: 'known', credential: VALID_CREDENTIAL });

    const result = await authenticator(credentials, cache).execute(`Bearer ${STORED_KEY}`);

    expect(result).toEqual({
      authenticated: true,
      tenant: {
        tenantId: '0199a000-0000-7000-8000-000000000002',
        apiKeyId: '0199a000-0000-7000-8000-000000000001',
        keyPrefix: 'ptn_01234567',
      },
    });
    expect(credentials.lookups).toEqual([]);
  });

  it('rejects a key cached as unknown without reading the database', async () => {
    const credentials = storing(VALID_CREDENTIAL);
    const cache = await caching({ kind: 'unknown' });

    const result = await authenticator(credentials, cache).execute(`Bearer ${STORED_KEY}`);

    expect(result).toEqual({ authenticated: false, reason: 'unknown', keyPrefix: 'ptn_01234567' });
    expect(credentials.lookups).toEqual([]);
  });

  it.each([
    [
      'a stored valid key as valid for the positive ttl',
      STORED_KEY,
      STORED_KEY_HASH,
      { entry: { kind: 'known', credential: VALID_CREDENTIAL }, ttlSeconds: 60 },
    ],
    [
      'an unknown key as unknown for the negative ttl',
      UNKNOWN_KEY,
      UNKNOWN_KEY_HASH,
      { entry: { kind: 'unknown' }, ttlSeconds: 10 },
    ],
  ] as const)('on a cache miss remembers %s', async (_case, key, keyHash, expected) => {
    const cache = new InMemoryAuthKeyCache();

    await authenticator(storing(VALID_CREDENTIAL), cache).execute(`Bearer ${key}`);

    expect(cache.entryFor(keyHash)).toEqual(expected);
  });

  it('rejects a cached key that expired after it was cached, without reading the database', async () => {
    const credentials = storing(VALID_CREDENTIAL);
    const oneSecondAgo = new Date(NOW.getTime() - 1_000);
    const cache = await caching({
      kind: 'known',
      credential: { ...VALID_CREDENTIAL, expiresAt: oneSecondAgo },
    });

    const result = await authenticator(credentials, cache).execute(`Bearer ${STORED_KEY}`);

    expect(result).toEqual({ authenticated: false, reason: 'expired', keyPrefix: 'ptn_01234567' });
    expect(credentials.lookups).toEqual([]);
  });

  it.each([
    ['in 30.2 s, rounded up', 31, 30_200],
    ['in 2 h, capped by the positive ttl', 60, 2 * 60 * 60 * 1_000],
  ])(
    'caches a key that expires %s for %i seconds',
    async (_case, ttlSeconds, millisecondsToExpiry) => {
      const expiresAt = new Date(NOW.getTime() + millisecondsToExpiry);
      const cache = new InMemoryAuthKeyCache();

      await authenticator(storing({ ...VALID_CREDENTIAL, expiresAt }), cache).execute(
        `Bearer ${STORED_KEY}`,
      );

      expect(cache.entryFor(STORED_KEY_HASH)?.ttlSeconds).toBe(ttlSeconds);
    },
  );

  it.each([
    [
      'records the last use of a key that authenticates',
      {},
      [{ tenantId: VALID_CREDENTIAL.tenantId, apiKeyId: VALID_CREDENTIAL.apiKeyId }],
    ],
    [
      'records nothing for a key that is rejected',
      { revokedAt: new Date('2026-11-28T12:00:00.000Z') },
      [],
    ],
  ] as const)('%s', async (_case, change, expected) => {
    const lastUsed = new RecordingLastUsed();

    await authenticator(storing({ ...VALID_CREDENTIAL, ...change }), undefined, lastUsed).execute(
      `Bearer ${STORED_KEY}`,
    );

    expect(lastUsed.recorded).toEqual(expected);
  });

  it.each([
    ['never finishes', () => new Promise<void>(() => undefined), [], 1],
    ['fails because Redis is down', () => Promise.reject(REDIS_DOWN), [REDIS_DOWN], 0],
  ] as const)(
    'authenticates without waiting for a last-use recording that %s, reporting its failure',
    async (_case, record, expectedFailures, expectedStillInFlight) => {
      const failures: unknown[] = [];
      const pendingWrites = new PendingWrites((error) => failures.push(error));
      const authenticate = authenticator(
        storing(VALID_CREDENTIAL),
        undefined,
        { record },
        pendingWrites,
      );

      const result = await authenticate.execute(`Bearer ${STORED_KEY}`);
      const stillInFlight = await pendingWrites.settle(SETTLE_CEILING_MS);

      expect(result).toMatchObject({ authenticated: true });
      expect(failures).toEqual(expectedFailures);
      expect(stillInFlight).toBe(expectedStillInFlight);
    },
  );

  it.each([
    ['looking the key up', () => new UnreachableLookupCache()],
    ['caching the key', () => new UnwritableCache()],
  ])(
    'with Redis failing while %s, authenticates against Postgres without caching and reports the failure',
    async (_case, unreachableCache) => {
      const cache = unreachableCache();
      const failures: unknown[] = [];
      const authenticate = authenticator(
        storing(VALID_CREDENTIAL),
        cache,
        undefined,
        undefined,
        (error) => failures.push(error),
      );

      const result = await authenticate.execute(`Bearer ${STORED_KEY}`);

      expect(result).toMatchObject({ authenticated: true });
      expect(cache.entryFor(STORED_KEY_HASH)).toBeUndefined();
      expect(failures).toEqual([REDIS_DOWN]);
    },
  );

  describe('with Postgres down', () => {
    it('authenticates a key cached as valid', async () => {
      const cache = await caching({ kind: 'known', credential: VALID_CREDENTIAL });

      const result = await authenticator(unreachableDatabase, cache).execute(
        `Bearer ${STORED_KEY}`,
      );

      expect(result).toMatchObject({ authenticated: true });
    });

    it.each([
      ['Redis is up', () => new InMemoryAuthKeyCache()],
      ['Redis is down too', () => new UnreachableLookupCache()],
    ])(
      'fails with the database error instead of calling an uncached key unknown when %s',
      async (_case, cache) => {
        const authenticate = authenticator(unreachableDatabase, cache());

        await expect(authenticate.execute(`Bearer ${STORED_KEY}`)).rejects.toBe(POSTGRES_DOWN);
      },
    );
  });
});
