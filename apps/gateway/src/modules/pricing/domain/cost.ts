import { Money } from './money';
import type { ModelPrice } from './model-price';

const TOKENS_PER_PRICE_UNIT = 1_000_000n;

export interface TokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export function calculateCost(usage: TokenUsage, price: ModelPrice): Money {
  const inputCost = BigInt(usage.inputTokens) * price.inputPerMillionTokens.microUsd;
  const outputCost = BigInt(usage.outputTokens) * price.outputPerMillionTokens.microUsd;
  return Money.ofMicroUsd(divideRoundingHalfToEven(inputCost + outputCost, TOKENS_PER_PRICE_UNIT));
}

function divideRoundingHalfToEven(dividend: bigint, divisor: bigint): bigint {
  const quotient = dividend / divisor;
  const twiceRemainder = (dividend % divisor) * 2n;
  if (twiceRemainder > divisor) return quotient + 1n;
  if (twiceRemainder === divisor && isOdd(quotient)) return quotient + 1n;
  return quotient;
}

function isOdd(value: bigint): boolean {
  return value % 2n !== 0n;
}
