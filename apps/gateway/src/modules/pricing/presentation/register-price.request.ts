import { z } from 'zod';
import { Money } from '../domain/money';

const MAX_MODEL_LENGTH = 200;
const DOLLARS_MESSAGE =
  'must be a non-negative decimal string in dollars with up to 6 decimal places, such as "0.15".';

const dollarsPerMillionTokensSchema = z.string().transform((text, context) => {
  const money = Money.parseDollars(text);
  if (money === undefined) {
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
