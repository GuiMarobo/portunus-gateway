import type { ProviderRegistry } from '../../providers/domain/provider-registry';
import type { AliasTarget } from '../domain/model-alias';
import { UnconfiguredProviderError } from '../domain/unconfigured-provider.error';

const NOT_FOUND_INDEX = -1;

export function ensureTargetsConfigured(
  targets: readonly AliasTarget[],
  providers: ProviderRegistry,
): void {
  const unconfiguredIndex = targets.findIndex((target) => !providers.isConfigured(target.provider));
  if (unconfiguredIndex !== NOT_FOUND_INDEX) {
    throw new UnconfiguredProviderError(unconfiguredIndex);
  }
}
