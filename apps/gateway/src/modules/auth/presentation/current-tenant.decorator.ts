import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AuthenticatedTenant } from '../domain/authenticated-tenant';
import type { TenantAuthenticatedRequest } from './tenant-authenticated-request';

export const CurrentTenant = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedTenant => {
    const { authenticatedTenant } = context.switchToHttp().getRequest<TenantAuthenticatedRequest>();
    if (authenticatedTenant === undefined) {
      throw new Error('CurrentTenant used on a route the TenantGuard does not protect');
    }
    return authenticatedTenant;
  },
);
