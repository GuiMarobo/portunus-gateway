import { Module } from '@nestjs/common';
import { CreateAliasUseCase } from './application/create-alias.use-case';
import { GetAliasUseCase } from './application/get-alias.use-case';
import { ListAliasesUseCase } from './application/list-aliases.use-case';
import { ALIAS_REPOSITORY, type AliasRepository } from './domain/alias.repository';
import { DrizzleAliasRepository } from './infrastructure/drizzle-alias.repository';
import { AliasesController } from './presentation/aliases.controller';

@Module({
  controllers: [AliasesController],
  providers: [
    { provide: ALIAS_REPOSITORY, useClass: DrizzleAliasRepository },
    {
      provide: CreateAliasUseCase,
      useFactory: (repository: AliasRepository) => new CreateAliasUseCase(repository),
      inject: [ALIAS_REPOSITORY],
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
})
export class RoutingModule {}
