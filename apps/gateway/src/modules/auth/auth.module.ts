import { type DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthenticateApiKeyUseCase } from './application/authenticate-api-key.use-case';
import { IssueApiKeyUseCase } from './application/issue-api-key.use-case';
import { ListApiKeysUseCase } from './application/list-api-keys.use-case';
import {
  API_KEY_CREDENTIAL_REPOSITORY,
  type ApiKeyCredentialRepository,
} from './domain/api-key-credential.repository';
import { API_KEY_REPOSITORY, type ApiKeyRepository } from './domain/api-key.repository';
import { CLOCK, type Clock } from './domain/clock';
import { RANDOM_SOURCE, type RandomSource } from './domain/random-source';
import { CryptoRandomSource } from './infrastructure/crypto-random-source';
import { DrizzleApiKeyRepository } from './infrastructure/drizzle-api-key.repository';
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
        { provide: RANDOM_SOURCE, useClass: CryptoRandomSource },
        { provide: CLOCK, useValue: clock },
        {
          provide: IssueApiKeyUseCase,
          useFactory: (repository: ApiKeyRepository, random: RandomSource, clock: Clock) =>
            new IssueApiKeyUseCase(repository, random, clock),
          inject: [API_KEY_REPOSITORY, RANDOM_SOURCE, CLOCK],
        },
        {
          provide: ListApiKeysUseCase,
          useFactory: (repository: ApiKeyRepository) => new ListApiKeysUseCase(repository),
          inject: [API_KEY_REPOSITORY],
        },
        {
          provide: AuthenticateApiKeyUseCase,
          useFactory: (credentials: ApiKeyCredentialRepository, clock: Clock) =>
            new AuthenticateApiKeyUseCase(credentials, clock),
          inject: [API_KEY_CREDENTIAL_REPOSITORY, CLOCK],
        },
        { provide: APP_GUARD, useClass: TenantGuard },
      ],
    };
  }
}
