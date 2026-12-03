import type { RandomSource } from '../../../shared/domain/random-source';

const COMPLETION_ID_PREFIX = 'chatcmpl-';
const SUFFIX_LENGTH = 24;
const BASE62_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BYTE_VALUES = 256;
const UNBIASED_BYTE_LIMIT = BYTE_VALUES - (BYTE_VALUES % BASE62_ALPHABET.length);

export function generateCompletionId(random: RandomSource): string {
  let suffix = '';
  while (suffix.length < SUFFIX_LENGTH) {
    suffix += unbiasedCharacters(random.bytes(SUFFIX_LENGTH - suffix.length));
  }
  return COMPLETION_ID_PREFIX + suffix;
}

function unbiasedCharacters(bytes: Uint8Array): string {
  return Array.from(bytes)
    .filter((byte) => byte < UNBIASED_BYTE_LIMIT)
    .map((byte) => BASE62_ALPHABET.charAt(byte % BASE62_ALPHABET.length))
    .join('');
}
