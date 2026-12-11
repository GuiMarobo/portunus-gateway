import { Controller, Get } from '@nestjs/common';
import { ListAliasesUseCase } from '../application/list-aliases.use-case';
import { type ModelListResponse, toModelListResponse } from './model.response';

@Controller('v1/models')
export class ModelsController {
  constructor(private readonly listAliases: ListAliasesUseCase) {}

  @Get()
  async list(): Promise<ModelListResponse> {
    return toModelListResponse(await this.listAliases.execute());
  }
}
