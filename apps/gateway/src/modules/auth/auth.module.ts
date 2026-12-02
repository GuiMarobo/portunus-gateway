import { type DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { GatewayConfig } from '../../gateway-config';
import { AuthenticateApiKeyUseCase } from './application/authenticate-api-key.use-case';
import { IssueApiKeyUseCase } from './application/issue-api-key.use-case';
import { ListApiKeysUseCase } from './application/list-api-keys.use-case';
import { RevokeApiKeyUseCase } from './application/revoke-api-key.use-case';
import {
  API_KEY_CREDENTIAL_REPOSITORY,
  type ApiKeyCredentialRepository,
} from './domain/api-key-credential.repository';
import { API_KEY_REPOSITORY, type ApiKeyRepository } from './domain/api-key.repository';
import { AUTH_KEY_CACHE, type AuthKeyCache } from './domain/auth-key-cache';
import { CLOCK, type Clock } from '../../shared/domain/clock';
import { LAST_USED_RECORDER, type LastUsedRecorder } from './domain/last-used-recorder';
import { RANDOM_SOURCE, type RandomSource } from '../../shared/domain/random-source';
import { CryptoRandomSource } from '../../shared/infrastructure/crypto-random-source';
import { DrizzleApiKeyRepository } from './infrastructure/drizzle-api-key.repository';
import { LoggedCacheFailures } from './infrastructure/logged-cache-failures';
import { LoggedPendingWrites } from './infrastructure/logged-pending-writes';
import { RedisAuthKeyCache } from './infrastructure/redis-auth-key-cache';
import { RedisLastUsedRecorder } from './infrastructure/redis-last-used-recorder';
import { ApiKeysController } from './presentation/api-keys.controller';
import { TenantGuard } from './presentation/tenant.guard';

@Module({})
export class AuthModule {
  static register(clock: Clock): DynamicModule {
    return {
      module: AuthModule,
      controllers: [ApiKeysController],
      providers: [
        { provide: API_KEY_REPOSITORY, useClass: DrizzleApiKeyRepository },
        { provide: API_KEY_CREDENTIAL_REPOSITORY, useExisting: API_KEY_REPOSITORY },
        { provide: AUTH_KEY_CACHE, useClass: RedisAuthKeyCache },
        { provide: RANDOM_SOURCE, useClass: CryptoRandomSource },
        { provide: CLOCK, useValue: clock },
        { provide: LAST_USED_RECORDER, useClass: RedisLastUsedRecorder },
        LoggedPendingWrites,
        LoggedCacheFailures,
        {
          provide: IssueApiKeyUseCase,
          useFactory: (
            repository: ApiKeyRepository,
            cache: AuthKeyCache,
            random: RandomSource,
            clock: Clock,
          ) => new IssueApiKeyUseCase(repository, cache, random, clock),
          inject: [API_KEY_REPOSITORY, AUTH_KEY_CACHE, RANDOM_SOURCE, CLOCK],
        },
        {
          provide: ListApiKeysUseCase,
          useFactory: (repository: ApiKeyRepository) => new ListApiKeysUseCase(repository),
          inject: [API_KEY_REPOSITORY],
        },
        {
          provide: RevokeApiKeyUseCase,
          useFactory: (repository: ApiKeyRepository, cache: AuthKeyCache) =>
            new RevokeApiKeyUseCase(repository, cache),
          inject: [API_KEY_REPOSITORY, AUTH_KEY_CACHE],
        },
        {
          provide: AuthenticateApiKeyUseCase,
          useFactory: (
            credentials: ApiKeyCredentialRepository,
            cache: AuthKeyCache,
            clock: Clock,
            config: GatewayConfig,
            lastUsed: LastUsedRecorder,
            pendingWrites: LoggedPendingWrites,
            cacheFailures: LoggedCacheFailures,
          ) =>
            new AuthenticateApiKeyUseCase(
              credentials,
              cache,
              clock,
              {
                positiveSeconds: config.AUTH_CACHE_TTL_SECONDS,
                negativeSeconds: config.AUTH_NEGATIVE_CACHE_TTL_SECONDS,
              },
              lastUsed,
              pendingWrites,
              cacheFailures.report,
            ),
          inject: [
            API_KEY_CREDENTIAL_REPOSITORY,
            AUTH_KEY_CACHE,
            CLOCK,
            GatewayConfig,
            LAST_USED_RECORDER,
            LoggedPendingWrites,
            LoggedCacheFailures,
          ],
        },
        { provide: APP_GUARD, useClass: TenantGuard },
      ],
    };
  }
}
