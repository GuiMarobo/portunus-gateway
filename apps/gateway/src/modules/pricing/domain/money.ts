import { NegativeMoneyError } from './negative-money.error';

const DECIMAL_PLACES = 6;
const MICRO_USD_PER_DOLLAR = 10n ** BigInt(DECIMAL_PLACES);
const DOLLARS_TEXT = new RegExp(`^(\\d+)(?:\\.(\\d{1,${String(DECIMAL_PLACES)}}))?$`);

export class Money {
  readonly #microUsd: bigint;

  private constructor(microUsd: bigint) {
    this.#microUsd = microUsd;
  }

  static parseDollars(text: string): Money | undefined {
    const match = DOLLARS_TEXT.exec(text);
    if (!match) return undefined;
    const [, dollars = '', fraction = ''] = match;
    const fractionMicroUsd = BigInt(fraction.padEnd(DECIMAL_PLACES, '0'));
    return new Money(BigInt(dollars) * MICRO_USD_PER_DOLLAR + fractionMicroUsd);
  }

  static ofMicroUsd(microUsd: bigint): Money {
    if (microUsd < 0n) throw new NegativeMoneyError();
    return new Money(microUsd);
  }

  get microUsd(): bigint {
    return this.#microUsd;
  }

  plus(other: Money): Money {
    return new Money(this.#microUsd + other.#microUsd);
  }

  compareTo(other: Money): -1 | 0 | 1 {
    if (this.#microUsd < other.#microUsd) return -1;
    if (this.#microUsd > other.#microUsd) return 1;
    return 0;
  }

  toDollars(): string {
    const dollars = this.#microUsd / MICRO_USD_PER_DOLLAR;
    const fraction = this.#microUsd % MICRO_USD_PER_DOLLAR;
    return `${dollars.toString()}.${fraction.toString().padStart(DECIMAL_PLACES, '0')}`;
  }
}
