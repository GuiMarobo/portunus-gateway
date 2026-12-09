import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { openAiErrors } from '@portunus/common';
import { ZodValidationPipe } from '../../../zod-validation.pipe';
import { CreateAliasUseCase } from '../application/create-alias.use-case';
import { GetAliasUseCase } from '../application/get-alias.use-case';
import { ListAliasesUseCase } from '../application/list-aliases.use-case';
import { AliasNameTakenError } from '../domain/alias-name-taken.error';
import { AliasNotFoundError } from '../domain/alias-not-found.error';
import { UnconfiguredProviderError } from '../domain/unconfigured-provider.error';
import { UnknownProviderError } from '../domain/unknown-provider.error';
import {
  type AliasListResponse,
  type AliasResponse,
  toAliasListResponse,
  toAliasResponse,
} from './alias.response';
import { type CreateAliasRequest, createAliasRequestSchema } from './create-alias.request';

const ALIAS_NAME_TAKEN_MESSAGE = 'A model alias with this name already exists.';
const UNKNOWN_PROVIDER_MESSAGE = 'No provider exists with this slug.';
const UNCONFIGURED_PROVIDER_MESSAGE = 'This provider is not configured on this gateway instance.';
const ALIAS_NOT_FOUND_MESSAGE = 'No model alias exists with this name.';

function targetProviderParam(targetIndex: number): string {
  return `targets.${String(targetIndex)}.provider`;
}

function toHttpError(error: unknown): unknown {
  if (error instanceof AliasNameTakenError) {
    return openAiErrors.conflict(ALIAS_NAME_TAKEN_MESSAGE);
  }
  if (error instanceof AliasNotFoundError) {
    return openAiErrors.notFound(ALIAS_NOT_FOUND_MESSAGE);
  }
  if (error instanceof UnknownProviderError) {
    return openAiErrors.badRequest(
      UNKNOWN_PROVIDER_MESSAGE,
      targetProviderParam(error.targetIndex),
    );
  }
  if (error instanceof UnconfiguredProviderError) {
    return openAiErrors.badRequest(
      UNCONFIGURED_PROVIDER_MESSAGE,
      targetProviderParam(error.targetIndex),
    );
  }
  return error;
}

@Controller('admin/aliases')
export class AliasesController {
  constructor(
    private readonly createAlias: CreateAliasUseCase,
    private readonly listAliases: ListAliasesUseCase,
    private readonly getAlias: GetAliasUseCase,
  ) {}

  @Post()
  async create(
    @Body(new ZodValidationPipe(createAliasRequestSchema)) request: CreateAliasRequest,
  ): Promise<AliasResponse> {
    try {
      return toAliasResponse(await this.createAlias.execute(request));
    } catch (error) {
      throw toHttpError(error);
    }
  }

  @Get()
  async list(): Promise<AliasListResponse> {
    return toAliasListResponse(await this.listAliases.execute());
  }

  @Get(':name')
  async get(@Param('name') name: string): Promise<AliasResponse> {
    try {
      return toAliasResponse(await this.getAlias.execute(name));
    } catch (error) {
      throw toHttpError(error);
    }
  }
}
