import { z } from 'zod';
import { priceModelSchema } from './price-model.schema';

export const listPricesQuerySchema = z.object({
  provider: z.string().min(1),
  model: priceModelSchema,
});

export type ListPricesQuery = z.infer<typeof listPricesQuerySchema>;
