import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';

const COMPOSE_ENV_FILE = resolve(__dirname, '../../../../infra/.env');
const POSTGRES_PORT = 5432;
const HEALTHCHECK_INTERVAL_MS = 1_000;
const HEALTHCHECK_RETRIES = 30;

export const TEST_DATABASE_USER = 'portunus';
export const TEST_DATABASE_PASSWORD = 'integration_test_only';
export const TEST_DATABASE_NAME = 'portunus_test';

export function composeImage(variable: string): string {
  const image = parseEnv(readFileSync(COMPOSE_ENV_FILE, 'utf8'))[variable];
  if (!image) {
    throw new Error(`${variable} is not set in ${COMPOSE_ENV_FILE}`);
  }
  return image;
}

export function startPostgresContainer(): Promise<StartedTestContainer> {
  return new GenericContainer(composeImage('POSTGRES_IMAGE'))
    .withEnvironment({
      POSTGRES_USER: TEST_DATABASE_USER,
      POSTGRES_PASSWORD: TEST_DATABASE_PASSWORD,
      POSTGRES_DB: TEST_DATABASE_NAME,
    })
    .withExposedPorts(POSTGRES_PORT)
    .withHealthCheck({
      test: [
        'CMD-SHELL',
        `pg_isready -h 127.0.0.1 -U ${TEST_DATABASE_USER} -d ${TEST_DATABASE_NAME}`,
      ],
      interval: HEALTHCHECK_INTERVAL_MS,
      retries: HEALTHCHECK_RETRIES,
    })
    .withWaitStrategy(Wait.forHealthCheck())
    .start();
}

export function postgresUrl(container: StartedTestContainer): string {
  const host = container.getHost();
  const port = container.getMappedPort(POSTGRES_PORT);
  return `postgres://${TEST_DATABASE_USER}:${TEST_DATABASE_PASSWORD}@${host}:${String(port)}/${TEST_DATABASE_NAME}`;
}
