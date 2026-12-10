import { Module } from '@nestjs/common';
import { PROVIDER_REGISTRY, type ProviderRegistry } from '../providers/domain/provider-registry';
import { ProvidersModule } from '../providers/providers.module';
import { CreateAliasUseCase } from './application/create-alias.use-case';
import { GetAliasUseCase } from './application/get-alias.use-case';
import { ListAliasesUseCase } from './application/list-aliases.use-case';
import { ALIAS_CATALOG } from './domain/alias-catalog';
import { ALIAS_REPOSITORY, type AliasRepository } from './domain/alias.repository';
import { DrizzleAliasRepository } from './infrastructure/drizzle-alias.repository';
import { AliasesController } from './presentation/aliases.controller';

@Module({
  imports: [ProvidersModule],
  controllers: [AliasesController],
  providers: [
    { provide: ALIAS_REPOSITORY, useClass: DrizzleAliasRepository },
    { provide: ALIAS_CATALOG, useExisting: ALIAS_REPOSITORY },
    {
      provide: CreateAliasUseCase,
      useFactory: (repository: AliasRepository, providers: ProviderRegistry) =>
        new CreateAliasUseCase(repository, providers),
      inject: [ALIAS_REPOSITORY, PROVIDER_REGISTRY],
    },
    {
      provide: ListAliasesUseCase,
      useFactory: (repository: AliasRepository) => new ListAliasesUseCase(repository),
      inject: [ALIAS_REPOSITORY],
    },
    {
      provide: GetAliasUseCase,
      useFactory: (repository: AliasRepository) => new GetAliasUseCase(repository),
      inject: [ALIAS_REPOSITORY],
    },
  ],
  exports: [ALIAS_CATALOG],
})
export class RoutingModule {}
