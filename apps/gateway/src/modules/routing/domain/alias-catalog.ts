import type { AliasTarget } from './model-alias';

export const ALIAS_CATALOG = Symbol('AliasCatalog');

export interface AliasCatalog {
  targetsOf(aliasName: string): Promise<readonly AliasTarget[] | undefined>;
}
