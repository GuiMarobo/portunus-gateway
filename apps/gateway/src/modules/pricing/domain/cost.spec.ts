import { describe, expect, it } from 'vitest';
import { calculateCost } from './cost';
import { Money } from './money';
import type { ModelPrice } from './model-price';

const VALID_FROM = new Date('2026-12-01T00:00:00.000Z');

function pricePerMillionTokens(inputMicroUsd: bigint, outputMicroUsd: bigint): ModelPrice {
  return {
    inputPerMillionTokens: Money.ofMicroUsd(inputMicroUsd),
    outputPerMillionTokens: Money.ofMicroUsd(outputMicroUsd),
    validFrom: VALID_FROM,
  };
}

describe('calculateCost', () => {
  it.each([
    {
      case: 'no tokens cost nothing',
      input: 0,
      output: 0,
      inputPrice: 150_000n,
      outputPrice: 600_000n,
      cost: 0n,
    },
    {
      case: 'input only, as in embeddings',
      input: 1_000,
      output: 0,
      inputPrice: 20_000n,
      outputPrice: 0n,
      cost: 20n,
    },
    {
      case: 'input and output',
      input: 1_000,
      output: 500,
      inputPrice: 150_000n,
      outputPrice: 600_000n,
      cost: 450n,
    },
    {
      case: 'exactly 2.5 rounds down to the even 2',
      input: 25,
      output: 0,
      inputPrice: 100_000n,
      outputPrice: 0n,
      cost: 2n,
    },
    {
      case: 'exactly 3.5 rounds up to the even 4',
      input: 35,
      output: 0,
      inputPrice: 100_000n,
      outputPrice: 0n,
      cost: 4n,
    },
    {
      case: '0.1 micro-USD rounds to zero',
      input: 1,
      output: 0,
      inputPrice: 100_000n,
      outputPrice: 0n,
      cost: 0n,
    },
    {
      case: '0.6 micro-USD rounds up to 1',
      input: 6,
      output: 0,
      inputPrice: 100_000n,
      outputPrice: 0n,
      cost: 1n,
    },
    {
      case: 'input and output are rounded once, together',
      input: 1,
      output: 1,
      inputPrice: 300_000n,
      outputPrice: 300_000n,
      cost: 1n,
    },
    {
      case: 'millions of tokens at US$ 100 per 1M lose nothing',
      input: 123_456_789,
      output: 98_765_432,
      inputPrice: 100_000_000n,
      outputPrice: 100_000_000n,
      cost: 22_222_222_100n,
    },
  ])('$case', ({ input, output, inputPrice, outputPrice, cost }) => {
    const usage = { inputTokens: input, outputTokens: output };

    expect(calculateCost(usage, pricePerMillionTokens(inputPrice, outputPrice)).microUsd).toBe(
      cost,
    );
  });
});
