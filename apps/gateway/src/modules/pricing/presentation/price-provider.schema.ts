import { z } from 'zod';

const MAX_PROVIDER_LENGTH = 200;

export const priceProviderSchema = z.string().max(MAX_PROVIDER_LENGTH);
