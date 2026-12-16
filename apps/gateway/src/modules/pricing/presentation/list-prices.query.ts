import { z } from 'zod';
import { priceModelSchema } from './price-model.schema';
import { priceProviderSchema } from './price-provider.schema';

export const listPricesQuerySchema = z.object({
  provider: priceProviderSchema.min(1),
  model: priceModelSchema,
});

export type ListPricesQuery = z.infer<typeof listPricesQuerySchema>;
