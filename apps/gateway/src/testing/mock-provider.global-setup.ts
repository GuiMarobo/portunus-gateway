import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { GenericContainer, Wait } from 'testcontainers';
import type { TestProject } from 'vitest/node' with { 'resolution-mode': 'import' };
import { MOCK_PROVIDER_CONTAINER_ID, MOCK_PROVIDER_ORIGIN } from './mock-provider';

const REPOSITORY_ROOT = resolve(__dirname, '../../../..');
const COMPOSE_ENV_FILE = resolve(REPOSITORY_ROOT, 'infra/.env');
const MOCK_DOCKERFILE = 'apps/mock-provider/Dockerfile';
const MOCK_CONTAINER_PORT = 3001;

function composeImage(variable: string): string {
  const image = parseEnv(readFileSync(COMPOSE_ENV_FILE, 'utf8'))[variable];
  if (!image) {
    throw new Error(`${variable} is not set in ${COMPOSE_ENV_FILE}`);
  }
  return image;
}

export default async function startMockProvider(
  project: TestProject,
): Promise<() => Promise<void>> {
  const image = await GenericContainer.fromDockerfile(REPOSITORY_ROOT, MOCK_DOCKERFILE)
    .withBuildArgs({ NODE_IMAGE: composeImage('NODE_IMAGE') })
    .build();
  const mock = await image
    .withExposedPorts(MOCK_CONTAINER_PORT)
    .withWaitStrategy(Wait.forHealthCheck())
    .start();
  project.provide(
    MOCK_PROVIDER_ORIGIN,
    `http://${mock.getHost()}:${String(mock.getMappedPort(MOCK_CONTAINER_PORT))}`,
  );
  project.provide(MOCK_PROVIDER_CONTAINER_ID, mock.getId());
  return async () => {
    await mock.stop();
  };
}
