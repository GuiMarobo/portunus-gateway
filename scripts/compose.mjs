import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const COMPOSE_FILE = 'infra/docker-compose.yml';
const SHARED_ENV_FILE = 'infra/.env';
const CHECKOUT_ENV_FILE = 'infra/.env.local';
const SPAWN_FAILURE_EXIT_CODE = 1;

const envFileArgs = [SHARED_ENV_FILE, CHECKOUT_ENV_FILE]
  .filter((file) => existsSync(file))
  .flatMap((file) => ['--env-file', file]);

const { status } = spawnSync(
  'docker',
  ['compose', '-f', COMPOSE_FILE, ...envFileArgs, ...process.argv.slice(2)],
  { stdio: 'inherit' },
);

process.exit(status ?? SPAWN_FAILURE_EXIT_CODE);
