import type { StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startPostgresContainer, TEST_DATABASE_NAME, TEST_DATABASE_USER } from './testing';

function psql(container: StartedTestContainer, ...commands: string[]) {
  const commandArgs = commands.flatMap((command) => ['-c', command]);
  return container.exec([
    'psql',
    '-v',
    'ON_ERROR_STOP=1',
    '-qtA',
    '-U',
    TEST_DATABASE_USER,
    '-d',
    TEST_DATABASE_NAME,
    ...commandArgs,
  ]);
}

describe('postgres image from compose', () => {
  let postgres: StartedTestContainer | undefined;

  beforeAll(async () => {
    postgres = await startPostgresContainer();
  });

  afterAll(async () => {
    await postgres?.stop();
  });

  it('enables pgvector and computes vector distances', async () => {
    if (!postgres) {
      throw new Error('postgres container did not start');
    }
    const result = await psql(
      postgres,
      'CREATE EXTENSION vector',
      "SELECT '[1,2,3]'::vector <-> '[1,2,4]'::vector",
    );

    expect({ exitCode: result.exitCode, stdout: result.stdout.trim() }).toEqual({
      exitCode: 0,
      stdout: '1',
    });
  });
});
