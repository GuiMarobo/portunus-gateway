import { Module } from '@nestjs/common';
import { GatewayConfig } from '../../gateway-config';
import { catalogCache } from '../../shared/infrastructure/catalog-cache';
import { PRICE_CATALOG } from './domain/price-catalog';
import { PRICE_REPOSITORY } from './domain/price.repository';
import { CachedPriceRepository } from './infrastructure/cached-price.repository';
import { DrizzlePriceRepository } from './infrastructure/drizzle-price.repository';

@Module({
  providers: [
    DrizzlePriceRepository,
    {
      provide: PRICE_REPOSITORY,
      useFactory: (prices: DrizzlePriceRepository, config: GatewayConfig) =>
        new CachedPriceRepository(prices, catalogCache(config.CATALOG_CACHE_TTL_SECONDS)),
      inject: [DrizzlePriceRepository, GatewayConfig],
    },
    { provide: PRICE_CATALOG, useExisting: PRICE_REPOSITORY },
  ],
  exports: [PRICE_REPOSITORY, PRICE_CATALOG],
})
export class PriceCatalogModule {}
