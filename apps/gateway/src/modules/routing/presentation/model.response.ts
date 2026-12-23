import type { ModelAlias } from '../domain/model-alias';

const LIST_OBJECT = 'list';
const MODEL_OBJECT = 'model';
const MODEL_OWNER = 'portunus';
const MILLISECONDS_PER_SECOND = 1000;

export interface ModelResponse {
  readonly id: string;
  readonly object: typeof MODEL_OBJECT;
  readonly created: number;
  readonly owned_by: typeof MODEL_OWNER;
}

export interface ModelListResponse {
  readonly object: typeof LIST_OBJECT;
  readonly data: ModelResponse[];
}

function toUnixSeconds(instant: Date): number {
  return Math.floor(instant.getTime() / MILLISECONDS_PER_SECOND);
}

function toModelResponse(alias: ModelAlias): ModelResponse {
  return {
    id: alias.name,
    object: MODEL_OBJECT,
    created: toUnixSeconds(alias.createdAt),
    owned_by: MODEL_OWNER,
  };
}

export function toModelListResponse(aliases: ModelAlias[]): ModelListResponse {
  return { object: LIST_OBJECT, data: aliases.map(toModelResponse) };
}
