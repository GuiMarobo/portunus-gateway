import type { ProviderRegistry } from '../../providers/domain/provider-registry';
import type { AliasRepository } from '../domain/alias.repository';
import type { ModelAlias, NewModelAlias } from '../domain/model-alias';
import { UnconfiguredProviderError } from '../domain/unconfigured-provider.error';

const NOT_FOUND_INDEX = -1;

export class CreateAliasUseCase {
  constructor(
    private readonly aliases: AliasRepository,
    private readonly providers: ProviderRegistry,
  ) {}

  async execute(alias: NewModelAlias): Promise<ModelAlias> {
    const unconfiguredIndex = alias.targets.findIndex(
      (target) => !this.providers.isConfigured(target.provider),
    );
    if (unconfiguredIndex !== NOT_FOUND_INDEX) {
      throw new UnconfiguredProviderError(unconfiguredIndex);
    }
    return this.aliases.create(alias);
  }
}
