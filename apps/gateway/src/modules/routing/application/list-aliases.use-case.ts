import type { AliasRepository } from '../domain/alias.repository';
import type { ModelAlias } from '../domain/model-alias';

export class ListAliasesUseCase {
  constructor(private readonly aliases: AliasRepository) {}

  execute(): Promise<ModelAlias[]> {
    return this.aliases.list();
  }
}
