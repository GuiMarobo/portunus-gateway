import type { AliasRepository } from '../domain/alias.repository';
import type { ModelAlias, NewModelAlias } from '../domain/model-alias';

export class CreateAliasUseCase {
  constructor(private readonly aliases: AliasRepository) {}

  execute(alias: NewModelAlias): Promise<ModelAlias> {
    return this.aliases.create(alias);
  }
}
