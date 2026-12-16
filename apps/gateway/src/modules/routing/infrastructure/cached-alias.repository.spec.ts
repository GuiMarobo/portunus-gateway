import { describe, expect, it } from 'vitest';
import { SettableMonotonicClock } from '../../../testing/settable-monotonic-clock';
import { TtlCache } from '../../../shared/infrastructure/ttl-cache';
import type { AliasCatalog } from '../domain/alias-catalog';
import type { AliasRepository } from '../domain/alias.repository';
import type { AliasTarget, ModelAlias, NewModelAlias } from '../domain/model-alias';
import { CachedAliasRepository } from './cached-alias.repository';

const TTL_MS = 30_000;
const MAX_ENTRIES = 100;
const CREATED_AT = new Date('2026-12-02T10:00:00.000Z');
const SMALL: readonly AliasTarget[] = [{ provider: 'mock', model: 'mock-small' }];
const LARGE: readonly AliasTarget[] = [{ provider: 'mock', model: 'mock-large' }];

class InMemoryAliasRepository implements AliasRepository, AliasCatalog {
  private readonly aliases = new Map<string, ModelAlias>();

  create(alias: NewModelAlias): Promise<ModelAlias> {
    const created = { ...alias, id: alias.name, createdAt: CREATED_AT, updatedAt: CREATED_AT };
    this.aliases.set(alias.name, created);
    return Promise.resolve(created);
  }

  list(): Promise<ModelAlias[]> {
    return Promise.resolve([...this.aliases.values()]);
  }

  findByName(name: string): Promise<ModelAlias | undefined> {
    return Promise.resolve(this.aliases.get(name));
  }

  targetsOf(aliasName: string): Promise<readonly AliasTarget[] | undefined> {
    return Promise.resolve(this.aliases.get(aliasName)?.targets);
  }

  replaceTargets(name: string, targets: readonly AliasTarget[]): Promise<ModelAlias | undefined> {
    const alias = this.aliases.get(name);
    if (!alias) return Promise.resolve(undefined);
    const replaced = { ...alias, targets };
    this.aliases.set(name, replaced);
    return Promise.resolve(replaced);
  }

  deleteByName(name: string): Promise<boolean> {
    return Promise.resolve(this.aliases.delete(name));
  }
}

function cachedOver(database: InMemoryAliasRepository): CachedAliasRepository {
  const cache = new TtlCache<readonly AliasTarget[] | undefined>({
    ttlMs: TTL_MS,
    maxEntries: MAX_ENTRIES,
    clock: new SettableMonotonicClock(),
  });
  return new CachedAliasRepository(database, cache);
}

describe('CachedAliasRepository', () => {
  it('keeps answering the cached targets while another instance changes the alias within the TTL', async () => {
    const database = new InMemoryAliasRepository();
    const aliases = cachedOver(database);
    await database.create({ name: 'fast', targets: SMALL });

    await aliases.targetsOf('fast');
    await database.replaceTargets('fast', LARGE);

    expect(await aliases.targetsOf('fast')).toEqual(SMALL);
  });

  it.each<{
    write: string;
    existingTargets: readonly AliasTarget[] | undefined;
    apply: (aliases: CachedAliasRepository) => Promise<unknown>;
    targetsAfter: readonly AliasTarget[] | undefined;
  }>([
    {
      write: 'creating an alias remembered as absent',
      existingTargets: undefined,
      apply: (aliases) => aliases.create({ name: 'fast', targets: SMALL }),
      targetsAfter: SMALL,
    },
    {
      write: 'replacing the targets',
      existingTargets: SMALL,
      apply: (aliases) => aliases.replaceTargets('fast', LARGE),
      targetsAfter: LARGE,
    },
    {
      write: 'deleting the alias',
      existingTargets: SMALL,
      apply: (aliases) => aliases.deleteByName('fast'),
      targetsAfter: undefined,
    },
  ])(
    'answers the next lookup from the database right after $write',
    async ({ existingTargets, apply, targetsAfter }) => {
      const database = new InMemoryAliasRepository();
      const aliases = cachedOver(database);
      if (existingTargets) await database.create({ name: 'fast', targets: existingTargets });

      await aliases.targetsOf('fast');
      await apply(aliases);

      expect(await aliases.targetsOf('fast')).toEqual(targetsAfter);
    },
  );
});
