import type { LlmProvider } from '../domain/llm-provider';
import { ProviderNotConfiguredError } from '../domain/provider-not-configured.error';
import type { ProviderRegistry } from '../domain/provider-registry';

export class ConfiguredProviderRegistry implements ProviderRegistry {
  constructor(private readonly providers: ReadonlyMap<string, LlmProvider>) {}

  isConfigured(slug: string): boolean {
    return this.providers.has(slug);
  }

  get(slug: string): LlmProvider {
    const provider = this.providers.get(slug);
    if (provider === undefined) {
      throw new ProviderNotConfiguredError(slug);
    }
    return provider;
  }
}
