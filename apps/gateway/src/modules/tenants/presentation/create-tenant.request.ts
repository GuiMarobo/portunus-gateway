import { z } from 'zod';

const MAX_TENANT_NAME_LENGTH = 200;

export const createTenantRequestSchema = z.object({
  name: z.string().trim().min(1).max(MAX_TENANT_NAME_LENGTH),
});

export type CreateTenantRequest = z.infer<typeof createTenantRequestSchema>;
