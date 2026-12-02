import { existsSync } from 'node:fs';
import { defineConfig } from 'drizzle-kit';

const GATEWAY_ENV_FILE = '../../apps/gateway/.env';

if (existsSync(GATEWAY_ENV_FILE)) {
  process.loadEnvFile(GATEWAY_ENV_FILE);
}

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './migrations',
  dbCredentials: { url: process.env.DATABASE_URL ?? '' },
});
