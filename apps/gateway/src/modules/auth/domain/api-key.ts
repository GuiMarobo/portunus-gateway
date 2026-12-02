export interface ApiKey {
  readonly id: string;
  readonly tenantId: string;
  readonly keyPrefix: string;
  readonly name: string | null;
  readonly expiresAt: Date | null;
  readonly revokedAt: Date | null;
  readonly lastUsedAt: Date | null;
  readonly createdAt: Date;
}
