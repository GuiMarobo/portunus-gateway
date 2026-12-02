import { describe, expect, it } from 'vitest';
import { type ApiKeyCredential, rejectionOf } from './api-key-credential';

const NOW = new Date('2026-11-29T12:00:00.000Z');
const ONE_MILLISECOND_LATER = new Date('2026-11-29T12:00:00.001Z');
const SAME_INSTANT_AS_NOW = new Date('2026-11-29T12:00:00.000Z');
const YESTERDAY = new Date('2026-11-28T12:00:00.000Z');

const VALID_CREDENTIAL: ApiKeyCredential = {
  apiKeyId: '0199a000-0000-7000-8000-000000000001',
  tenantId: '0199a000-0000-7000-8000-000000000002',
  keyPrefix: 'ptn_AbCdEfGh',
  expiresAt: null,
  revokedAt: null,
  tenantStatus: 'active',
};

describe('rejectionOf', () => {
  it.each([
    ['accepts a key with no expiration', {}, undefined],
    ['accepts a key expiring after now', { expiresAt: ONE_MILLISECOND_LATER }, undefined],
    ['rejects a key expiring exactly at now', { expiresAt: SAME_INSTANT_AS_NOW }, 'expired'],
    ['rejects a revoked key', { revokedAt: YESTERDAY }, 'revoked'],
    ['rejects a key of a suspended tenant', { tenantStatus: 'suspended' }, 'tenant_suspended'],
  ] as const)('%s', (_case, overrides, expected) => {
    expect(rejectionOf({ ...VALID_CREDENTIAL, ...overrides }, NOW)).toBe(expected);
  });
});
