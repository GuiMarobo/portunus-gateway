import { z } from 'zod';
import { aliasTargetsSchema } from './create-alias.request';

export const replaceAliasTargetsRequestSchema = z.object({
  targets: aliasTargetsSchema,
});

export type ReplaceAliasTargetsRequest = z.infer<typeof replaceAliasTargetsRequestSchema>;
