import { Injectable } from '@nestjs/common';
import {
  aliasTargets,
  asc,
  type Database,
  eq,
  inArray,
  isUniqueViolation,
  MODEL_ALIASES_NAME_UNIQUE_CONSTRAINT,
  modelAliases,
  providers,
  type SQL,
  sql,
} from '@portunus/database';
import { DatabaseConnection } from '../../../database-connection';
import type { AliasCatalog } from '../domain/alias-catalog';
import { AliasNameTakenError } from '../domain/alias-name-taken.error';
import type { AliasRepository } from '../domain/alias.repository';
import type { AliasTarget, ModelAlias, NewModelAlias } from '../domain/model-alias';
import { UnknownProviderError } from '../domain/unknown-provider.error';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

const ALIAS_COLUMNS = {
  id: modelAliases.id,
  name: modelAliases.name,
  createdAt: modelAliases.createdAt,
  updatedAt: modelAliases.updatedAt,
};

const ALIAS_WITH_TARGET_COLUMNS = {
  ...ALIAS_COLUMNS,
  provider: providers.slug,
  model: aliasTargets.model,
};

interface ResolvedTarget {
  readonly providerId: string;
  readonly model: string;
}

interface AliasWithTargetRow {
  readonly id: string;
  readonly name: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly provider: string;
  readonly model: string;
}

@Injectable()
export class DrizzleAliasRepository implements AliasRepository, AliasCatalog {
  constructor(private readonly connection: DatabaseConnection) {}

  async create(alias: NewModelAlias): Promise<ModelAlias> {
    try {
      return await this.connection.db.transaction((transaction) => this.insert(transaction, alias));
    } catch (error) {
      if (isUniqueViolation(error, MODEL_ALIASES_NAME_UNIQUE_CONSTRAINT)) {
        throw new AliasNameTakenError();
      }
      throw error;
    }
  }

  list(): Promise<ModelAlias[]> {
    return this.selectAliases();
  }

  async findByName(name: string): Promise<ModelAlias | undefined> {
    const [alias] = await this.selectAliases(eq(modelAliases.name, name));
    return alias;
  }

  async targetsOf(aliasName: string): Promise<readonly AliasTarget[] | undefined> {
    return (await this.findByName(aliasName))?.targets;
  }

  replaceTargets(name: string, targets: readonly AliasTarget[]): Promise<ModelAlias | undefined> {
    return this.connection.db.transaction(async (transaction) => {
      const [touched] = await transaction
        .update(modelAliases)
        .set({ updatedAt: sql`now()` })
        .where(eq(modelAliases.name, name))
        .returning(ALIAS_COLUMNS);
      if (!touched) {
        return undefined;
      }
      const resolvedTargets = await this.resolveTargets(transaction, targets);
      await transaction.delete(aliasTargets).where(eq(aliasTargets.aliasId, touched.id));
      await this.insertTargets(transaction, touched.id, resolvedTargets);
      return { ...touched, targets };
    });
  }

  async deleteByName(name: string): Promise<boolean> {
    const deleted = await this.connection.db
      .delete(modelAliases)
      .where(eq(modelAliases.name, name))
      .returning({ id: modelAliases.id });
    return deleted.length > 0;
  }

  private async insert(transaction: Transaction, alias: NewModelAlias): Promise<ModelAlias> {
    const resolvedTargets = await this.resolveTargets(transaction, alias.targets);
    const [created] = await transaction
      .insert(modelAliases)
      .values({ name: alias.name })
      .returning(ALIAS_COLUMNS);
    if (!created) {
      throw new Error('model alias insert returned no row');
    }
    await this.insertTargets(transaction, created.id, resolvedTargets);
    return { ...created, targets: alias.targets };
  }

  private async insertTargets(
    transaction: Transaction,
    aliasId: string,
    resolvedTargets: readonly ResolvedTarget[],
  ): Promise<void> {
    await transaction
      .insert(aliasTargets)
      .values(resolvedTargets.map((target, position) => ({ aliasId, position, ...target })));
  }

  private async resolveTargets(
    transaction: Transaction,
    targets: readonly AliasTarget[],
  ): Promise<ResolvedTarget[]> {
    const slugs = targets.map((target) => target.provider);
    const found = await transaction
      .select({ id: providers.id, slug: providers.slug })
      .from(providers)
      .where(inArray(providers.slug, slugs));
    const idBySlug = new Map(found.map((provider) => [provider.slug, provider.id]));
    return targets.map((target, targetIndex) => {
      const providerId = idBySlug.get(target.provider);
      if (providerId === undefined) {
        throw new UnknownProviderError(targetIndex);
      }
      return { providerId, model: target.model };
    });
  }

  private async selectAliases(filter?: SQL): Promise<ModelAlias[]> {
    const rows = await this.connection.db
      .select(ALIAS_WITH_TARGET_COLUMNS)
      .from(modelAliases)
      .innerJoin(aliasTargets, eq(aliasTargets.aliasId, modelAliases.id))
      .innerJoin(providers, eq(providers.id, aliasTargets.providerId))
      .where(filter)
      .orderBy(asc(modelAliases.name), asc(aliasTargets.position));
    return groupByAlias(rows);
  }
}

function groupByAlias(rows: readonly AliasWithTargetRow[]): ModelAlias[] {
  const aliases = new Map<string, ModelAlias & { targets: AliasTarget[] }>();
  for (const { provider, model, ...alias } of rows) {
    const grouped = aliases.get(alias.id) ?? { ...alias, targets: [] };
    grouped.targets.push({ provider, model });
    aliases.set(alias.id, grouped);
  }
  return [...aliases.values()];
}
