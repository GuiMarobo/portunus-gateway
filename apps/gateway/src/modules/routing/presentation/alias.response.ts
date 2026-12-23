import type { AliasTarget, ModelAlias } from '../domain/model-alias';

const LIST_OBJECT = 'list';

export interface AliasTargetResponse {
  readonly provider: string;
  readonly model: string;
}

export interface AliasResponse {
  readonly id: string;
  readonly name: string;
  readonly targets: AliasTargetResponse[];
  readonly created_at: string;
  readonly updated_at: string;
}

export interface AliasListResponse {
  readonly object: typeof LIST_OBJECT;
  readonly data: AliasResponse[];
}

function toAliasTargetResponse(target: AliasTarget): AliasTargetResponse {
  return { provider: target.provider, model: target.model };
}

export function toAliasResponse(alias: ModelAlias): AliasResponse {
  return {
    id: alias.id,
    name: alias.name,
    targets: alias.targets.map(toAliasTargetResponse),
    created_at: alias.createdAt.toISOString(),
    updated_at: alias.updatedAt.toISOString(),
  };
}

export function toAliasListResponse(aliases: ModelAlias[]): AliasListResponse {
  return { object: LIST_OBJECT, data: aliases.map(toAliasResponse) };
}
