import { Controller, Get } from '@nestjs/common';
import { ListProvidersUseCase } from '../application/list-providers.use-case';
import { type ProviderListResponse, toProviderListResponse } from './provider.response';

@Controller('admin/providers')
export class ProvidersController {
  constructor(private readonly listProviders: ListProvidersUseCase) {}

  @Get()
  async list(): Promise<ProviderListResponse> {
    return toProviderListResponse(await this.listProviders.execute());
  }
}
