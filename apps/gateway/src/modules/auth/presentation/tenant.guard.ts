import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { openAiErrors } from '@portunus/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import {
  AuthenticateApiKeyUseCase,
  type AuthenticationResult,
} from '../application/authenticate-api-key.use-case';
import type { TenantAuthenticatedRequest } from './tenant-authenticated-request';

type Rejection = Extract<AuthenticationResult, { authenticated: false }>;

const TENANT_ROUTE_SEGMENT = 'v1';
const PATH_SEPARATOR = '/';
const INVALID_API_KEY_MESSAGE = 'Invalid API key. Send it as Authorization: Bearer <api key>.';
const AUTHENTICATION_REJECTED_MESSAGE = 'authentication rejected';

function isTenantRoute(routeUrl: string | undefined): boolean {
  return routeUrl?.split(PATH_SEPARATOR)[1] === TENANT_ROUTE_SEGMENT;
}

@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
    private readonly authenticate: AuthenticateApiKeyUseCase,
    @InjectPinoLogger(TenantGuard.name) private readonly logger: PinoLogger,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<TenantAuthenticatedRequest>();
    if (!isTenantRoute(request.routeOptions.url)) {
      return true;
    }
    const result = await this.authenticate.execute(request.headers.authorization);
    if (!result.authenticated) {
      this.logRejection(result);
      throw openAiErrors.invalidApiKey(INVALID_API_KEY_MESSAGE);
    }
    request.authenticatedTenant = result.tenant;
    this.logger.assign({ tenant_id: result.tenant.tenantId });
    return true;
  }

  private logRejection({ reason, keyPrefix }: Rejection): void {
    const prefix = keyPrefix === null ? {} : { key_prefix: keyPrefix };
    this.logger.info({ reason, ...prefix }, AUTHENTICATION_REJECTED_MESSAGE);
  }
}
