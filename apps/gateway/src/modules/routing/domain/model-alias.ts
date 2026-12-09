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
