import { z } from 'zod';

const MAX_API_KEY_NAME_LENGTH = 200;

export const issueApiKeyRequestSchema = z.object({
  name: z.string().trim().min(1).max(MAX_API_KEY_NAME_LENGTH).optional(),
  expires_at: z.iso
    .datetime({ offset: true })
    .transform((value) => new Date(value))
    .optional(),
});

export type IssueApiKeyRequest = z.infer<typeof issueApiKeyRequestSchema>;
