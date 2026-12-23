import type { LlmProvider } from './llm-provider';

export const PROVIDER_REGISTRY = Symbol('ProviderRegistry');

export interface ProviderRegistry {
  isConfigured(slug: string): boolean;
  get(slug: string): LlmProvider;
}
