export const ALIAS_NAME_FORMAT = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export function isAliasName(name: string): boolean {
  return ALIAS_NAME_FORMAT.test(name);
}

export interface AliasTarget {
  readonly provider: string;
  readonly model: string;
}

export interface NewModelAlias {
  readonly name: string;
  readonly targets: readonly AliasTarget[];
}

export interface ModelAlias extends NewModelAlias {
  readonly id: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}
