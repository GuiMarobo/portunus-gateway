export interface AuthenticatedTenant {
  readonly tenantId: string;
  readonly apiKeyId: string;
  readonly keyPrefix: string;
}
