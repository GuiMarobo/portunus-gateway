import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ApiKeyCredential } from '../domain/api-key-credential';
import type { ApiKeyCredentialRepository } from '../domain/api-key-credential.repository';
import { AuthenticateApiKeyUseCase } from './authenticate-api-key.use-case';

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

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function storing(credential: ApiKeyCredential): InMemoryApiKeyCredentials {
  return new InMemoryApiKeyCredentials(new Map([[sha256Hex(STORED_KEY), credential]]));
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
    const authenticate = new AuthenticateApiKeyUseCase(credentials, fixedClock);

    const result = await authenticate.execute(authorization);

    expect(result).toEqual({ authenticated: false, reason, keyPrefix: null });
    expect(credentials.lookups).toEqual([]);
  });

  it('rejects a well-formed key whose hash is not stored as unknown, keeping its prefix', async () => {
    const authenticate = new AuthenticateApiKeyUseCase(storing(VALID_CREDENTIAL), fixedClock);

    const result = await authenticate.execute(`Bearer ${UNKNOWN_KEY}`);

    expect(result).toEqual({ authenticated: false, reason: 'unknown', keyPrefix: 'ptn_zyxwvuts' });
  });

  it('applies the validity rule with the injected clock to the stored key', async () => {
    const expiredAtNow = storing({ ...VALID_CREDENTIAL, expiresAt: NOW });
    const authenticate = new AuthenticateApiKeyUseCase(expiredAtNow, fixedClock);

    const result = await authenticate.execute(`Bearer ${STORED_KEY}`);

    expect(result).toEqual({ authenticated: false, reason: 'expired', keyPrefix: 'ptn_01234567' });
  });

  it('authenticates a valid stored key as its tenant', async () => {
    const authenticate = new AuthenticateApiKeyUseCase(storing(VALID_CREDENTIAL), fixedClock);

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
});
