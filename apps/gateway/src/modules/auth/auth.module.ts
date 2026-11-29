import { Module } from '@nestjs/common';
import { IssueApiKeyUseCase } from './application/issue-api-key.use-case';
import { ListApiKeysUseCase } from './application/list-api-keys.use-case';
import { API_KEY_REPOSITORY, type ApiKeyRepository } from './domain/api-key.repository';
import { CLOCK, type Clock } from './domain/clock';
import { RANDOM_SOURCE, type RandomSource } from './domain/random-source';
import { CryptoRandomSource } from './infrastructure/crypto-random-source';
import { DrizzleApiKeyRepository } from './infrastructure/drizzle-api-key.repository';
import { SystemClock } from './infrastructure/system-clock';
import { ApiKeysController } from './presentation/api-keys.controller';

@Module({
  controllers: [ApiKeysController],
  providers: [
    { provide: API_KEY_REPOSITORY, useClass: DrizzleApiKeyRepository },
    { provide: RANDOM_SOURCE, useClass: CryptoRandomSource },
    { provide: CLOCK, useClass: SystemClock },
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
  ],
})
export class AuthModule {}
