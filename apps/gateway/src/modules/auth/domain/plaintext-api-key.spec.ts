import { describe, expect, it } from 'vitest';
import { PlaintextApiKey } from './plaintext-api-key';
import type { RandomSource } from '../../../shared/domain/random-source';

const SECRET_BYTES = 32;
const ZERO_BYTES = new Uint8Array(SECRET_BYTES);
const ASCENDING_BYTES = Uint8Array.from({ length: SECRET_BYTES }, (_, index) => index + 1);
const VALID_SECRET = '0Eoh211G4c8wtVWM00my5rsNSFlKgaWqQ4mb8gdEqno';
const MAX_BYTES = new Uint8Array(SECRET_BYTES).fill(0xff);

function fixedRandomSource(bytes: Uint8Array): RandomSource {
  return { bytes: (size) => bytes.subarray(0, size) };
}

describe('PlaintextApiKey', () => {
  it.each([
    ['all zero bytes, left-padded to 43 characters', ZERO_BYTES, `ptn_${'0'.repeat(43)}`],
    ['bytes 0x01 to 0x20', ASCENDING_BYTES, 'ptn_0Eoh211G4c8wtVWM00my5rsNSFlKgaWqQ4mb8gdEqno'],
    [
      'the largest 32-byte value, still 43 characters',
      MAX_BYTES,
      'ptn_yhjskwdA6OZ1AL1YmHWZWm8LLG7HjnuCA2j5rOw8Xp1',
    ],
  ])('generates ptn_ plus 32 random bytes in base62 from %s', (_case, bytes, expected) => {
    expect(PlaintextApiKey.generate(fixedRandomSource(bytes)).value).toBe(expected);
  });

  it('exposes ptn_ plus the first 8 secret characters as the visible prefix', () => {
    expect(PlaintextApiKey.generate(fixedRandomSource(ASCENDING_BYTES)).prefix).toBe(
      'ptn_0Eoh211G',
    );
  });

  it.each([
    [ZERO_BYTES, 'dbf24b7fc78212741f71297994dff997945905493d8993332f63a3e90773f438'],
    [MAX_BYTES, '698215ac75b4a3b1d62c092c6edd52d6bb0a38de111db704f96c1d35280d83a6'],
  ])('hashes the whole key with SHA-256 into 32 bytes', (bytes, expectedHex) => {
    const hash = PlaintextApiKey.generate(fixedRandomSource(bytes)).hash();

    expect(hash.toString('hex')).toBe(expectedHex);
  });

  it('parses a well-formed key back into the same key', () => {
    expect(PlaintextApiKey.parse(`ptn_${VALID_SECRET}`)?.value).toBe(`ptn_${VALID_SECRET}`);
  });

  it.each([
    ['a different prefix', `sk-${VALID_SECRET}`],
    ['an uppercase prefix', `PTN_${VALID_SECRET}`],
    ['a secret one character short', `ptn_${VALID_SECRET.slice(1)}`],
    ['a secret one character long', `ptn_${VALID_SECRET}0`],
    ['a character outside base62', `ptn_${VALID_SECRET.slice(1)}-`],
    ['an empty string', ''],
  ])('rejects a string with %s', (_case, raw) => {
    expect(PlaintextApiKey.parse(raw)).toBeUndefined();
  });
});
