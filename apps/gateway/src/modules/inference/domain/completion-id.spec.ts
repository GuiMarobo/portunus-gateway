import { describe, expect, it } from 'vitest';
import type { RandomSource } from '../../../shared/domain/random-source';
import { generateCompletionId } from './completion-id';

function sequenceRandomSource(sequence: readonly number[]): RandomSource {
  let position = 0;
  return {
    bytes: (size) => {
      const slice = sequence.slice(position, position + size);
      if (slice.length < size) {
        throw new Error('random sequence exhausted');
      }
      position += size;
      return Uint8Array.from(slice);
    },
  };
}

const ASCENDING_FROM_ZERO = Array.from({ length: 24 }, (_, index) => index);
const ZEROS = (count: number): number[] => new Array<number>(count).fill(0);

describe('generateCompletionId', () => {
  it.each([
    ['bytes 0 to 23', ASCENDING_FROM_ZERO, 'chatcmpl-0123456789ABCDEFGHIJKLMN'],
    [
      'the highest unbiased byte 247 and the wrap-around byte 62',
      [247, 62, ...ZEROS(22)],
      'chatcmpl-z00000000000000000000000',
    ],
    [
      'biased bytes 248 and 255, discarded and redrawn',
      [248, 255, 61, ...ZEROS(21), 1, 2],
      'chatcmpl-z00000000000000000000012',
    ],
  ])('builds chatcmpl- plus 24 base62 characters from %s', (_case, sequence, expected) => {
    expect(generateCompletionId(sequenceRandomSource(sequence))).toBe(expected);
  });
});
