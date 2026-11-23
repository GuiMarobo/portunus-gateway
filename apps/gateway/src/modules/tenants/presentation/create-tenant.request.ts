import { z } from 'zod';

export const createTenantRequestSchema = z.object({
  name: z.string().min(1),
});

export type CreateTenantRequest = z.infer<typeof createTenantRequestSchema>;
