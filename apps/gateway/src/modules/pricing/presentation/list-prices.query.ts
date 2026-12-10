import { z } from 'zod';

export const listPricesQuerySchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
});

export type ListPricesQuery = z.infer<typeof listPricesQuerySchema>;
