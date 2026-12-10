import { type DynamicModule, Module } from '@nestjs/common';
import { CLOCK, type Clock } from '../../shared/domain/clock';
import { ListPriceHistoryUseCase } from './application/list-price-history.use-case';
import { RegisterPriceUseCase } from './application/register-price.use-case';
import { PRICE_REPOSITORY, type PriceRepository } from './domain/price.repository';
import { DrizzlePriceRepository } from './infrastructure/drizzle-price.repository';
import { PricesController } from './presentation/prices.controller';

@Module({})
export class PricingModule {
  static register(clock: Clock): DynamicModule {
    return {
      module: PricingModule,
      controllers: [PricesController],
      providers: [
        { provide: CLOCK, useValue: clock },
        { provide: PRICE_REPOSITORY, useClass: DrizzlePriceRepository },
        {
          provide: RegisterPriceUseCase,
          useFactory: (repository: PriceRepository, clock: Clock) =>
            new RegisterPriceUseCase(repository, clock),
          inject: [PRICE_REPOSITORY, CLOCK],
        },
        {
          provide: ListPriceHistoryUseCase,
          useFactory: (repository: PriceRepository) => new ListPriceHistoryUseCase(repository),
          inject: [PRICE_REPOSITORY],
        },
      ],
    };
  }
}
