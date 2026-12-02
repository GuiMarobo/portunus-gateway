import type { IncomingHttpHeaders } from 'node:http';
import type { AuthenticatedTenant } from '../domain/authenticated-tenant';

export interface TenantAuthenticatedRequest {
  readonly headers: IncomingHttpHeaders;
  readonly routeOptions: { readonly url?: string };
  authenticatedTenant?: AuthenticatedTenant;
}
