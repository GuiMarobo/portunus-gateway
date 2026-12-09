import { AliasNotFoundError } from '../domain/alias-not-found.error';
import type { AliasRepository } from '../domain/alias.repository';
import type { ModelAlias } from '../domain/model-alias';

export class GetAliasUseCase {
  constructor(private readonly aliases: AliasRepository) {}

  async execute(name: string): Promise<ModelAlias> {
    const alias = await this.aliases.findByName(name);
    if (!alias) {
      throw new AliasNotFoundError();
    }
    return alias;
  }
}
