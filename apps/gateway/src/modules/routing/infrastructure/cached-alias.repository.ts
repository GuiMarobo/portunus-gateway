import type { TtlCache } from '../../../shared/infrastructure/ttl-cache';
import type { AliasCatalog } from '../domain/alias-catalog';
import type { AliasRepository } from '../domain/alias.repository';
import type { AliasTarget, ModelAlias, NewModelAlias } from '../domain/model-alias';

export type AliasTargetsCache = TtlCache<readonly AliasTarget[] | undefined>;

export class CachedAliasRepository implements AliasRepository, AliasCatalog {
  constructor(
    private readonly aliases: AliasRepository & AliasCatalog,
    private readonly cache: AliasTargetsCache,
  ) {}

  targetsOf(aliasName: string): Promise<readonly AliasTarget[] | undefined> {
    return this.cache.getOrLoad(aliasName, () => this.aliases.targetsOf(aliasName));
  }

  async create(alias: NewModelAlias): Promise<ModelAlias> {
    const created = await this.aliases.create(alias);
    this.cache.invalidate(alias.name);
    return created;
  }

  async replaceTargets(
    name: string,
    targets: readonly AliasTarget[],
  ): Promise<ModelAlias | undefined> {
    const replaced = await this.aliases.replaceTargets(name, targets);
    this.cache.invalidate(name);
    return replaced;
  }

  async deleteByName(name: string): Promise<boolean> {
    const deleted = await this.aliases.deleteByName(name);
    this.cache.invalidate(name);
    return deleted;
  }

  list(): Promise<ModelAlias[]> {
    return this.aliases.list();
  }

  findByName(name: string): Promise<ModelAlias | undefined> {
    return this.aliases.findByName(name);
  }
}
