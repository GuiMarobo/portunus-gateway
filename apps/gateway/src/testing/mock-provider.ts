import { createInterface } from 'node:readline';
import { getContainerRuntimeClient } from 'testcontainers';
import { inject } from 'vitest';
import type { LogEntry } from './memory-log-destination';

export const MOCK_PROVIDER_ORIGIN = 'mockProviderOrigin';
export const MOCK_PROVIDER_CONTAINER_ID = 'mockProviderContainerId';

declare module 'vitest' {
  export interface ProvidedContext {
    [MOCK_PROVIDER_ORIGIN]: string;
    [MOCK_PROVIDER_CONTAINER_ID]: string;
  }
}

export function mockProviderBaseUrl(scenario?: string): string {
  const origin = inject(MOCK_PROVIDER_ORIGIN);
  return scenario === undefined
    ? `${origin}/v1`
    : `${origin}/scenarios/${encodeURIComponent(scenario)}/v1`;
}

export async function waitForMockProviderLogEntry(
  matches: (line: string) => boolean,
): Promise<LogEntry> {
  const { container } = await getContainerRuntimeClient();
  const output = await container.logs(container.getById(inject(MOCK_PROVIDER_CONTAINER_ID)));
  try {
    for await (const line of createInterface({ input: output })) {
      if (matches(line)) {
        return JSON.parse(line) as LogEntry;
      }
    }
  } finally {
    output.destroy();
  }
  throw new Error('the mock provider log ended without the expected line');
}
