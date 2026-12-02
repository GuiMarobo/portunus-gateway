import type { ApiKey } from '../domain/api-key';
import { isAcceptableExpiration } from '../domain/api-key-expiration';
import type { ApiKeyRepository } from '../domain/api-key.repository';
import type { AuthKeyCache } from '../domain/auth-key-cache';
import type { Clock } from '../../../shared/domain/clock';
import { InvalidExpirationError } from '../domain/invalid-expiration.error';
import { PlaintextApiKey } from '../domain/plaintext-api-key';
import type { RandomSource } from '../../../shared/domain/random-source';

export interface IssueApiKeyCommand {
  readonly name: string | null;
  readonly expiresAt: Date | null;
}

export type IssuedApiKey =
  | { readonly apiKey: ApiKey; readonly plaintext: PlaintextApiKey; readonly cacheForgotten: true }
  | {
      readonly apiKey: ApiKey;
      readonly plaintext: PlaintextApiKey;
      readonly cacheForgotten: false;
      readonly cause: unknown;
    };

export class IssueApiKeyUseCase {
  constructor(
    private readonly apiKeys: ApiKeyRepository,
    private readonly cache: AuthKeyCache,
    private readonly random: RandomSource,
    private readonly clock: Clock,
  ) {}

  async execute(tenantId: string, command: IssueApiKeyCommand): Promise<IssuedApiKey> {
    if (!isAcceptableExpiration(command.expiresAt, this.clock.now())) {
      throw new InvalidExpirationError();
    }
    const plaintext = PlaintextApiKey.generate(this.random);
    const apiKey = await this.apiKeys.create(tenantId, {
      keyHash: plaintext.hash(),
      keyPrefix: plaintext.prefix,
      name: command.name,
      expiresAt: command.expiresAt,
    });
    try {
      await this.cache.forget(plaintext.hash());
      return { apiKey, plaintext, cacheForgotten: true };
    } catch (cause) {
      return { apiKey, plaintext, cacheForgotten: false, cause };
    }
  }
}
