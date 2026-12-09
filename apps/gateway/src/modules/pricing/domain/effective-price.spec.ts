import { describe, expect, it } from 'vitest';
import { findEffectivePrice } from './effective-price';
import { Money } from './money';
import type { ModelPrice } from './model-price';

function priceValidFrom(validFrom: string, inputMicroUsd: bigint): ModelPrice {
  return {
    inputPerMillionTokens: Money.ofMicroUsd(inputMicroUsd),
    outputPerMillionTokens: Money.ofMicroUsd(inputMicroUsd * 4n),
    validFrom: new Date(validFrom),
  };
}

const LAUNCH_PRICE = priceValidFrom('2026-01-01T00:00:00.000Z', 150_000n);
const REVISED_PRICE = priceValidFrom('2026-06-01T00:00:00.000Z', 120_000n);
const SCHEDULED_PRICE = priceValidFrom('2027-01-01T00:00:00.000Z', 100_000n);
const UNORDERED_HISTORY = [REVISED_PRICE, SCHEDULED_PRICE, LAUNCH_PRICE];

describe('findEffectivePrice', () => {
  it.each([
    {
      case: 'no price before the first valid_from',
      at: '2025-12-31T23:59:59.999Z',
      expected: undefined,
    },
    {
      case: 'a price is valid from its exact valid_from',
      at: '2026-01-01T00:00:00.000Z',
      expected: LAUNCH_PRICE,
    },
    {
      case: 'a price stays valid until the next one starts',
      at: '2026-03-15T00:00:00.000Z',
      expected: LAUNCH_PRICE,
    },
    {
      case: 'the newer price takes over at its valid_from',
      at: '2026-06-01T00:00:00.000Z',
      expected: REVISED_PRICE,
    },
    {
      case: 'the most recent price not in the future wins over a scheduled one',
      at: '2026-12-09T00:00:00.000Z',
      expected: REVISED_PRICE,
    },
  ])('$case', ({ at, expected }) => {
    expect(findEffectivePrice(UNORDERED_HISTORY, new Date(at))).toBe(expected);
  });

  it('adding a new price does not change the price at an earlier instant', () => {
    const beforeTheChange = new Date('2026-03-15T00:00:00.000Z');

    expect(findEffectivePrice([LAUNCH_PRICE], beforeTheChange)).toBe(LAUNCH_PRICE);
    expect(findEffectivePrice([LAUNCH_PRICE, REVISED_PRICE], beforeTheChange)).toBe(LAUNCH_PRICE);
  });
});
