import { Module } from '@nestjs/common';
import { PRICE_CATALOG } from './domain/price-catalog';
import { DrizzlePriceRepository } from './infrastructure/drizzle-price.repository';

@Module({
  providers: [{ provide: PRICE_CATALOG, useClass: DrizzlePriceRepository }],
  exports: [PRICE_CATALOG],
})
export class PriceCatalogModule {}
