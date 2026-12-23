import { describe, expect, expectTypeOf, it } from 'vitest';
import { Money } from './money';
import { NegativeMoneyError } from './negative-money.error';

describe('Money.parseDollars', () => {
  it.each([
    ['fifteen cents', '0.15', 150_000n],
    ['one dollar', '1', 1_000_000n],
    ['zero', '0', 0n],
    ['one micro-dollar, the smallest unit', '0.000001', 1n],
  ])('converts %s to micro-USD', (_case, text, microUsd) => {
    expect(Money.parseDollars(text)?.microUsd).toBe(microUsd);
  });

  it.each([
    ['more than six decimal places', '0.0000001'],
    ['a negative sign', '-1'],
    ['scientific notation', '1e-6'],
    ['empty text', ''],
    ['a leading space', ' 1'],
    ['a trailing space', '1 '],
    ['a decimal comma', '0,15'],
  ])('rejects %s', (_case, text) => {
    expect(Money.parseDollars(text)).toBeUndefined();
  });
});

describe('Money.toDollars', () => {
  it.each([
    { microUsd: 0n, dollars: '0.000000' },
    { microUsd: 1n, dollars: '0.000001' },
    { microUsd: 150_000n, dollars: '0.150000' },
    { microUsd: 12_345_678n, dollars: '12.345678' },
  ])('formats $microUsd micro-USD as $dollars', ({ microUsd, dollars }) => {
    expect(Money.ofMicroUsd(microUsd).toDollars()).toBe(dollars);
  });
});

describe('Money arithmetic', () => {
  it('adds amounts exactly, where floating point would drift', () => {
    const sum = Money.ofMicroUsd(100_000n).plus(Money.ofMicroUsd(200_000n));

    expect(sum.toDollars()).toBe('0.300000');
  });

  it.each([
    { left: 1n, right: 2n, expected: -1 },
    { left: 2n, right: 2n, expected: 0 },
    { left: 3n, right: 2n, expected: 1 },
  ])('compares $left with $right as $expected', ({ left, right, expected }) => {
    expect(Money.ofMicroUsd(left).compareTo(Money.ofMicroUsd(right))).toBe(expected);
  });

  it('cannot be mixed with a bare number or an object of the same shape', () => {
    expectTypeOf<number>().not.toExtend<Money>();
    expectTypeOf<bigint>().not.toExtend<Money>();
    expectTypeOf<{ readonly microUsd: bigint }>().not.toExtend<Money>();
  });
});

describe('Money.ofMicroUsd', () => {
  it.each([
    ['zero', 0n],
    ['one micro-dollar', 1n],
  ])('accepts %s', (_case, microUsd) => {
    expect(Money.ofMicroUsd(microUsd).microUsd).toBe(microUsd);
  });

  it('rejects a negative amount, which no price or cost can be', () => {
    expect(() => Money.ofMicroUsd(-1n)).toThrow(NegativeMoneyError);
  });
});
