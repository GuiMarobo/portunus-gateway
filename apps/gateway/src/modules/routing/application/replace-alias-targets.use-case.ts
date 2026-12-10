import type { ProviderRegistry } from '../../providers/domain/provider-registry';
import { AliasNotFoundError } from '../domain/alias-not-found.error';
import type { AliasRepository } from '../domain/alias.repository';
import type { AliasTarget, ModelAlias } from '../domain/model-alias';
import { ensureTargetsConfigured } from './ensure-targets-configured';

export class ReplaceAliasTargetsUseCase {
  constructor(
    private readonly aliases: AliasRepository,
    private readonly providers: ProviderRegistry,
  ) {}

  async execute(name: string, targets: readonly AliasTarget[]): Promise<ModelAlias> {
    ensureTargetsConfigured(targets, this.providers);
    const alias = await this.aliases.replaceTargets(name, targets);
    if (!alias) {
      throw new AliasNotFoundError();
    }
    return alias;
  }
}
