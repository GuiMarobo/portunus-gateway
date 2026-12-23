import { z } from 'zod';

const MAX_MODEL_LENGTH = 200;

export const priceModelSchema = z.string().trim().min(1).max(MAX_MODEL_LENGTH);
