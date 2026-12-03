import { createHash } from 'node:crypto';
import { API_KEY_PREFIX } from './api-key-prefix';
import type { RandomSource } from '../../../shared/domain/random-source';

const SECRET_BYTES = 32;
const SECRET_LENGTH = 43;
const BASE62_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE62 = BigInt(BASE62_ALPHABET.length);
const BASE62_ZERO = BASE62_ALPHABET.charAt(0);
const BITS_PER_BYTE = 8n;
const KEY_FORMAT = new RegExp(`^${API_KEY_PREFIX}[0-9A-Za-z]{${String(SECRET_LENGTH)}}$`);
const HASH_ALGORITHM = 'sha256';
const VISIBLE_SECRET_CHARACTERS = 8;
const PREFIX_LENGTH = API_KEY_PREFIX.length + VISIBLE_SECRET_CHARACTERS;

export class PlaintextApiKey {
  private constructor(readonly value: string) {}

  static generate(random: RandomSource): PlaintextApiKey {
    return new PlaintextApiKey(API_KEY_PREFIX + toBase62(random.bytes(SECRET_BYTES)));
  }

  static parse(raw: string): PlaintextApiKey | undefined {
    return KEY_FORMAT.test(raw) ? new PlaintextApiKey(raw) : undefined;
  }

  get prefix(): string {
    return this.value.slice(0, PREFIX_LENGTH);
  }

  hash(): Buffer {
    return createHash(HASH_ALGORITHM).update(this.value).digest();
  }
}

function toBase62(bytes: Uint8Array): string {
  let remaining = toUnsignedInteger(bytes);
  let digits = '';
  while (remaining > 0n) {
    digits = BASE62_ALPHABET.charAt(Number(remaining % BASE62)) + digits;
    remaining /= BASE62;
  }
  return digits.padStart(SECRET_LENGTH, BASE62_ZERO);
}

function toUnsignedInteger(bytes: Uint8Array): bigint {
  return bytes.reduce((value, byte) => (value << BITS_PER_BYTE) | BigInt(byte), 0n);
}
