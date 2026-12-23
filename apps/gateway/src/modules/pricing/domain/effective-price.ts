import type { ModelPrice } from './model-price';

export function findEffectivePrice(
  history: readonly ModelPrice[],
  at: Date,
): ModelPrice | undefined {
  let effective: ModelPrice | undefined;
  for (const price of history) {
    if (startsAfter(price, at)) continue;
    if (!effective || startsAfter(price, effective.validFrom)) effective = price;
  }
  return effective;
}

function startsAfter(price: ModelPrice, instant: Date): boolean {
  return price.validFrom.getTime() > instant.getTime();
}
