import { Module } from '@nestjs/common';
import { GatewayConfig } from '../../gateway-config';
import { catalogCache } from '../../shared/infrastructure/catalog-cache';
import { PROVIDER_REGISTRY, type ProviderRegistry } from '../providers/domain/provider-registry';
import { ProvidersModule } from '../providers/providers.module';
import { CreateAliasUseCase } from './application/create-alias.use-case';
import { DeleteAliasUseCase } from './application/delete-alias.use-case';
import { GetAliasUseCase } from './application/get-alias.use-case';
import { ListAliasesUseCase } from './application/list-aliases.use-case';
import { ReplaceAliasTargetsUseCase } from './application/replace-alias-targets.use-case';
import { ALIAS_CATALOG } from './domain/alias-catalog';
import { ALIAS_REPOSITORY, type AliasRepository } from './domain/alias.repository';
import { CachedAliasRepository } from './infrastructure/cached-alias.repository';
import { DrizzleAliasRepository } from './infrastructure/drizzle-alias.repository';
import { AliasesController } from './presentation/aliases.controller';
import { ModelsController } from './presentation/models.controller';

@Module({
  imports: [ProvidersModule],
  controllers: [AliasesController, ModelsController],
  providers: [
    DrizzleAliasRepository,
    {
      provide: ALIAS_REPOSITORY,
      useFactory: (aliases: DrizzleAliasRepository, config: GatewayConfig) =>
        new CachedAliasRepository(aliases, catalogCache(config.CATALOG_CACHE_TTL_SECONDS)),
      inject: [DrizzleAliasRepository, GatewayConfig],
    },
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
    {
      provide: ReplaceAliasTargetsUseCase,
      useFactory: (repository: AliasRepository, providers: ProviderRegistry) =>
        new ReplaceAliasTargetsUseCase(repository, providers),
      inject: [ALIAS_REPOSITORY, PROVIDER_REGISTRY],
    },
    {
      provide: DeleteAliasUseCase,
      useFactory: (repository: AliasRepository) => new DeleteAliasUseCase(repository),
      inject: [ALIAS_REPOSITORY],
    },
  ],
  exports: [ALIAS_CATALOG],
})
export class RoutingModule {}
