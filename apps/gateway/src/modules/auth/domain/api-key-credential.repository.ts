import type { ApiKeyCredential } from './api-key-credential';

export const API_KEY_CREDENTIAL_REPOSITORY = Symbol('ApiKeyCredentialRepository');

export interface ApiKeyCredentialRepository {
  findByKeyHash(keyHash: Buffer): Promise<ApiKeyCredential | undefined>;
}
