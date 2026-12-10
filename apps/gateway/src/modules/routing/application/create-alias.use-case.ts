import type { ProviderRegistry } from '../../providers/domain/provider-registry';
import type { AliasRepository } from '../domain/alias.repository';
import type { ModelAlias, NewModelAlias } from '../domain/model-alias';
import { ensureTargetsConfigured } from './ensure-targets-configured';

export class CreateAliasUseCase {
  constructor(
    private readonly aliases: AliasRepository,
    private readonly providers: ProviderRegistry,
  ) {}

  async execute(alias: NewModelAlias): Promise<ModelAlias> {
    ensureTargetsConfigured(alias.targets, this.providers);
    return this.aliases.create(alias);
  }
}
