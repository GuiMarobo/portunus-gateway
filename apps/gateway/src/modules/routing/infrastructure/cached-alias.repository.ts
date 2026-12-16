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
    try {
      return await this.aliases.create(alias);
    } finally {
      this.cache.invalidate(alias.name);
    }
  }

  async replaceTargets(
    name: string,
    targets: readonly AliasTarget[],
  ): Promise<ModelAlias | undefined> {
    try {
      return await this.aliases.replaceTargets(name, targets);
    } finally {
      this.cache.invalidate(name);
    }
  }

  async deleteByName(name: string): Promise<boolean> {
    try {
      return await this.aliases.deleteByName(name);
    } finally {
      this.cache.invalidate(name);
    }
  }

  list(): Promise<ModelAlias[]> {
    return this.aliases.list();
  }

  findByName(name: string): Promise<ModelAlias | undefined> {
    return this.aliases.findByName(name);
  }
}
