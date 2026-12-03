import { inject } from 'vitest';

export const MOCK_PROVIDER_ORIGIN = 'mockProviderOrigin';

declare module 'vitest' {
  export interface ProvidedContext {
    [MOCK_PROVIDER_ORIGIN]: string;
  }
}

export function mockProviderBaseUrl(scenario?: string): string {
  const origin = inject(MOCK_PROVIDER_ORIGIN);
  return scenario === undefined
    ? `${origin}/v1`
    : `${origin}/scenarios/${encodeURIComponent(scenario)}/v1`;
}
