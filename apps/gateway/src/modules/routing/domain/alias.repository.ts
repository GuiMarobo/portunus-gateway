import type { AliasTarget, ModelAlias, NewModelAlias } from './model-alias';

export const ALIAS_REPOSITORY = Symbol('AliasRepository');

export interface AliasRepository {
  create(alias: NewModelAlias): Promise<ModelAlias>;
  list(): Promise<ModelAlias[]>;
  findByName(name: string): Promise<ModelAlias | undefined>;
  replaceTargets(name: string, targets: readonly AliasTarget[]): Promise<ModelAlias | undefined>;
  deleteByName(name: string): Promise<boolean>;
}
