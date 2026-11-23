import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client, type QueryResultRow } from 'pg';
import { postgresUrl, startPostgresContainer } from './postgres-container';

const MIGRATIONS_FOLDER = resolve(__dirname, '../../migrations');

export interface TestDatabase {
  readonly url: string;
  query<TRow extends QueryResultRow>(text: string, values?: unknown[]): Promise<TRow[]>;
  stop(): Promise<void>;
}

async function withClient<TResult>(
  url: string,
  work: (client: Client) => Promise<TResult>,
): Promise<TResult> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

export async function startTestDatabase(): Promise<TestDatabase> {
  const container = await startPostgresContainer();
  const url = postgresUrl(container);
  await withClient(url, (client) =>
    migrate(drizzle(client), { migrationsFolder: MIGRATIONS_FOLDER }),
  );
  return {
    url,
    query: <TRow extends QueryResultRow>(text: string, values?: unknown[]) =>
      withClient(url, async (client) => (await client.query<TRow>(text, values)).rows),
    stop: async () => {
      await container.stop();
    },
  };
}
