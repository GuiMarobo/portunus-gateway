import type { GatewayConfig } from '../../../gateway-config';
import type { LlmProvider } from '../domain/llm-provider';
import { MOCK_PROVIDER_SLUG, OPENAI_PROVIDER_SLUG } from '../domain/provider-slugs';
import { OpenAiAdapter } from './openai.adapter';

export function configuredProviders(config: GatewayConfig): ReadonlyMap<string, LlmProvider> {
  const providers = new Map<string, LlmProvider>();
  const timeouts = {
    timeoutMs: config.PROVIDER_TIMEOUT_MS,
    streamIdleTimeoutMs: config.PROVIDER_STREAM_IDLE_TIMEOUT_MS,
  };
  if (config.MOCK_PROVIDER_BASE_URL !== undefined && config.MOCK_PROVIDER_API_KEY !== undefined) {
    providers.set(
      MOCK_PROVIDER_SLUG,
      new OpenAiAdapter({
        baseUrl: config.MOCK_PROVIDER_BASE_URL,
        apiKey: config.MOCK_PROVIDER_API_KEY,
        ...timeouts,
      }),
    );
  }
  if (config.OPENAI_API_KEY !== undefined) {
    providers.set(
      OPENAI_PROVIDER_SLUG,
      new OpenAiAdapter({
        baseUrl: config.OPENAI_BASE_URL,
        apiKey: config.OPENAI_API_KEY,
        ...timeouts,
      }),
    );
  }
  return providers;
}
