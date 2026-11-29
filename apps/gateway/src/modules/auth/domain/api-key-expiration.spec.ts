import { describe, expect, it } from 'vitest';
import { isAcceptableExpiration } from './api-key-expiration';

const NOW = new Date('2026-11-29T12:00:00.000Z');
const ONE_MILLISECOND_LATER = new Date('2026-11-29T12:00:00.001Z');
const ONE_MILLISECOND_EARLIER = new Date('2026-11-29T11:59:59.999Z');
const SAME_INSTANT_AS_NOW = new Date('2026-11-29T12:00:00.000Z');

describe('isAcceptableExpiration', () => {
  it.each([
    ['accepts no expiration', null, true],
    ['accepts an expiration after now', ONE_MILLISECOND_LATER, true],
    ['rejects an expiration exactly at now', SAME_INSTANT_AS_NOW, false],
    ['rejects an expiration before now', ONE_MILLISECOND_EARLIER, false],
  ])('%s', (_case, expiresAt, expected) => {
    expect(isAcceptableExpiration(expiresAt, NOW)).toBe(expected);
  });
});
