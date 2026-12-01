import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { openAiErrors } from '@portunus/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { UuidParamPipe } from '../../../uuid-param.pipe';
import { ZodValidationPipe } from '../../../zod-validation.pipe';
import { type IssuedApiKey, IssueApiKeyUseCase } from '../application/issue-api-key.use-case';
import { ListApiKeysUseCase } from '../application/list-api-keys.use-case';
import { type ApiKeyRevocation, RevokeApiKeyUseCase } from '../application/revoke-api-key.use-case';
import type { ApiKey } from '../domain/api-key';
import { ApiKeyNotFoundError } from '../domain/api-key-not-found.error';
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
const API_KEY_REVOKED_MESSAGE = 'api key revoked';
const CACHE_INVALIDATION_FAILED_MESSAGE = 'api key cache invalidation failed';
const UNKNOWN_ERROR_NAME = 'UnknownError';
const CACHE_CONTROL_HEADER = 'Cache-Control';
const NEVER_STORE = 'no-store';

function errorNameOf(cause: unknown): string {
  return cause instanceof Error ? cause.name : UNKNOWN_ERROR_NAME;
}
const API_KEY_NOT_FOUND_MESSAGE = 'No API key exists with this id.';
const tenantIdPipe = new UuidParamPipe(TENANT_NOT_FOUND_MESSAGE);
const apiKeyIdPipe = new UuidParamPipe(API_KEY_NOT_FOUND_MESSAGE);

function toHttpError(error: unknown): unknown {
  if (error instanceof TenantNotFoundError) {
    return openAiErrors.notFound(TENANT_NOT_FOUND_MESSAGE);
  }
  if (error instanceof ApiKeyNotFoundError) {
    return openAiErrors.notFound(API_KEY_NOT_FOUND_MESSAGE);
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
    private readonly revokeApiKey: RevokeApiKeyUseCase,
    @InjectPinoLogger(ApiKeysController.name) private readonly logger: PinoLogger,
  ) {}

  @Post()
  @Header(CACHE_CONTROL_HEADER, NEVER_STORE)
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

  @Delete(':keyId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revoke(
    @Param('tenantId', tenantIdPipe) tenantId: string,
    @Param('keyId', apiKeyIdPipe) apiKeyId: string,
  ): Promise<void> {
    try {
      this.logRevoked(await this.revokeApiKey.execute(tenantId, apiKeyId));
    } catch (error) {
      throw toHttpError(error);
    }
  }

  private logRevoked(revocation: ApiKeyRevocation): void {
    const { apiKey } = revocation;
    this.logger.info(
      { tenant_id: apiKey.tenantId, api_key_id: apiKey.id, key_prefix: apiKey.keyPrefix },
      API_KEY_REVOKED_MESSAGE,
    );
    if (!revocation.cacheForgotten) {
      this.warnCacheNotInvalidated(apiKey, revocation.cause);
    }
  }

  private logIssued(issued: IssuedApiKey): void {
    const { apiKey } = issued;
    this.logger.info(
      { tenant_id: apiKey.tenantId, api_key_id: apiKey.id, key_prefix: apiKey.keyPrefix },
      API_KEY_ISSUED_MESSAGE,
    );
    if (!issued.cacheForgotten) {
      this.warnCacheNotInvalidated(apiKey, issued.cause);
    }
  }

  private warnCacheNotInvalidated(apiKey: Pick<ApiKey, 'tenantId' | 'id'>, cause: unknown): void {
    this.logger.warn(
      { tenant_id: apiKey.tenantId, api_key_id: apiKey.id, error_name: errorNameOf(cause) },
      CACHE_INVALIDATION_FAILED_MESSAGE,
    );
  }
}
