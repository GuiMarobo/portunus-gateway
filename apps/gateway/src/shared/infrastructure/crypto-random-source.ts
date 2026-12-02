import { randomBytes } from 'node:crypto';
import type { RandomSource } from '../domain/random-source';

export class CryptoRandomSource implements RandomSource {
  bytes(size: number): Uint8Array {
    return randomBytes(size);
  }
}
