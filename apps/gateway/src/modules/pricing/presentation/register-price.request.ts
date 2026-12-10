import { z } from 'zod';
import { Money } from '../domain/money';

const MAX_MODEL_LENGTH = 200;
const POSTGRES_BIGINT_MAX = 2n ** 63n - 1n;
const LARGEST_STORABLE_PRICE = Money.ofMicroUsd(POSTGRES_BIGINT_MAX);
const DOLLARS_MESSAGE = `must be a non-negative decimal string in dollars with up to 6 decimal places, such as "0.15", and at most ${LARGEST_STORABLE_PRICE.toDollars()}.`;

function isStorable(money: Money): boolean {
  return money.compareTo(LARGEST_STORABLE_PRICE) <= 0;
}

const dollarsPerMillionTokensSchema = z.string().transform((text, context) => {
  const money = Money.parseDollars(text);
  if (money === undefined || !isStorable(money)) {
    context.addIssue({ code: 'custom', message: DOLLARS_MESSAGE });
    return z.NEVER;
  }
  return money;
});

export const registerPriceRequestSchema = z.object({
  provider: z.string(),
  model: z.string().trim().min(1).max(MAX_MODEL_LENGTH),
  input_usd_per_1m: dollarsPerMillionTokensSchema,
  output_usd_per_1m: dollarsPerMillionTokensSchema,
  valid_from: z.iso
    .datetime({ offset: true })
    .transform((value) => new Date(value))
    .optional(),
});

export type RegisterPriceRequest = z.infer<typeof registerPriceRequestSchema>;
