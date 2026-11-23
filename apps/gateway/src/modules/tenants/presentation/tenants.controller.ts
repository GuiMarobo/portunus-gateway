import { Body, Controller, Post } from '@nestjs/common';
import { openAiErrors } from '@portunus/common';
import { ZodValidationPipe } from '../../../zod-validation.pipe';
import { CreateTenantUseCase } from '../application/create-tenant.use-case';
import { TenantNameTakenError } from '../domain/tenant-name-taken.error';
import { type CreateTenantRequest, createTenantRequestSchema } from './create-tenant.request';
import { type TenantResponse, toTenantResponse } from './tenant.response';

const TENANT_NAME_TAKEN_MESSAGE = 'A tenant with this name already exists.';

@Controller('admin/tenants')
export class TenantsController {
  constructor(private readonly createTenant: CreateTenantUseCase) {}

  @Post()
  async create(
    @Body(new ZodValidationPipe(createTenantRequestSchema)) request: CreateTenantRequest,
  ): Promise<TenantResponse> {
    try {
      return toTenantResponse(await this.createTenant.execute(request.name));
    } catch (error) {
      if (error instanceof TenantNameTakenError) {
        throw openAiErrors.conflict(TENANT_NAME_TAKEN_MESSAGE);
      }
      throw error;
    }
  }
}
