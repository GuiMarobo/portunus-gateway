import type { Money } from './money';

export interface ModelPrice {
  readonly inputPerMillionTokens: Money;
  readonly outputPerMillionTokens: Money;
  readonly validFrom: Date;
}
