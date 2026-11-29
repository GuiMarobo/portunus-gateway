import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { openAiErrors } from '@portunus/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { UuidParamPipe } from '../../../uuid-param.pipe';
import { ZodValidationPipe } from '../../../zod-validation.pipe';
import { type IssuedApiKey, IssueApiKeyUseCase } from '../application/issue-api-key.use-case';
import { ListApiKeysUseCase } from '../application/list-api-keys.use-case';
import { InvalidExpirationError } from '../domain/invalid-expiration.error';
import { TenantNotFoundError } from '../domain/tenant-not-found.error';
import {
  type ApiKeyListResponse,
  type IssuedApiKeyResponse,
  toApiKeyListResponse,
  toIssuedApiKeyResponse,
} from './api-key.response';
import { type IssueApiKeyRequest, issueApiKeyRequestSchema } from './issue-api-key.request';

const TENANT_NOT_FOUND_MESSAGE = 'No tenant exists with this id.';
const INVALID_EXPIRATION_MESSAGE = 'expires_at must be in the future.';
const EXPIRES_AT_PARAM = 'expires_at';
const API_KEY_ISSUED_MESSAGE = 'api key issued';
const tenantIdPipe = new UuidParamPipe(TENANT_NOT_FOUND_MESSAGE);

function toHttpError(error: unknown): unknown {
  if (error instanceof TenantNotFoundError) {
    return openAiErrors.notFound(TENANT_NOT_FOUND_MESSAGE);
  }
  if (error instanceof InvalidExpirationError) {
    return openAiErrors.badRequest(INVALID_EXPIRATION_MESSAGE, EXPIRES_AT_PARAM);
  }
  return error;
}

@Controller('admin/tenants/:tenantId/api-keys')
export class ApiKeysController {
  constructor(
    private readonly issueApiKey: IssueApiKeyUseCase,
    private readonly listApiKeys: ListApiKeysUseCase,
    @InjectPinoLogger(ApiKeysController.name) private readonly logger: PinoLogger,
  ) {}

  @Post()
  async issue(
    @Param('tenantId', tenantIdPipe) tenantId: string,
    @Body(new ZodValidationPipe(issueApiKeyRequestSchema)) request: IssueApiKeyRequest,
  ): Promise<IssuedApiKeyResponse> {
    try {
      const issued = await this.issueApiKey.execute(tenantId, {
        name: request.name ?? null,
        expiresAt: request.expires_at ?? null,
      });
      this.logIssued(issued);
      return toIssuedApiKeyResponse(issued);
    } catch (error) {
      throw toHttpError(error);
    }
  }

  @Get()
  async list(@Param('tenantId', tenantIdPipe) tenantId: string): Promise<ApiKeyListResponse> {
    try {
      return toApiKeyListResponse(await this.listApiKeys.execute(tenantId));
    } catch (error) {
      throw toHttpError(error);
    }
  }

  private logIssued({ apiKey }: IssuedApiKey): void {
    this.logger.info(
      { tenant_id: apiKey.tenantId, api_key_id: apiKey.id, key_prefix: apiKey.keyPrefix },
      API_KEY_ISSUED_MESSAGE,
    );
  }
}
