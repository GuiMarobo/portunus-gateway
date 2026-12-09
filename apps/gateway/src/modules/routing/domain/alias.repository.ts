import type { ModelAlias, NewModelAlias } from './model-alias';

export const ALIAS_REPOSITORY = Symbol('AliasRepository');

export interface AliasRepository {
  create(alias: NewModelAlias): Promise<ModelAlias>;
  list(): Promise<ModelAlias[]>;
  findByName(name: string): Promise<ModelAlias | undefined>;
}
