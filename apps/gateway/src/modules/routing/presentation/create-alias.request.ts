import { z } from 'zod';
import { ALIAS_NAME_FORMAT } from '../domain/model-alias';
const ALIAS_NAME_FORMAT_MESSAGE =
  'name must start with a lowercase letter or digit and have up to 64 lowercase letters, digits, ".", "_" or "-".';
const MIN_TARGETS = 1;
const MAX_TARGETS = 5;
const MAX_MODEL_LENGTH = 200;
const MAX_PROVIDER_LENGTH = 200;

const aliasTargetSchema = z.object({
  provider: z.string().max(MAX_PROVIDER_LENGTH),
  model: z.string().trim().min(1).max(MAX_MODEL_LENGTH),
});

export const aliasTargetsSchema = z.array(aliasTargetSchema).min(MIN_TARGETS).max(MAX_TARGETS);

export const createAliasRequestSchema = z.object({
  name: z.string().regex(ALIAS_NAME_FORMAT, ALIAS_NAME_FORMAT_MESSAGE),
  targets: aliasTargetsSchema,
});

export type CreateAliasRequest = z.infer<typeof createAliasRequestSchema>;
