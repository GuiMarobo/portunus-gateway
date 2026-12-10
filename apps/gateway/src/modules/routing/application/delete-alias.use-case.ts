import { AliasNotFoundError } from '../domain/alias-not-found.error';
import type { AliasRepository } from '../domain/alias.repository';

export class DeleteAliasUseCase {
  constructor(private readonly aliases: AliasRepository) {}

  async execute(name: string): Promise<void> {
    const deleted = await this.aliases.deleteByName(name);
    if (!deleted) {
      throw new AliasNotFoundError();
    }
  }
}
