import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  eq,
  isUniqueViolation,
  MODEL_PRICES_START_UNIQUE_INDEX,
  modelPrices,
  providers,
} from '@portunus/database';
import { DatabaseConnection } from '../../../database-connection';
import type { CatalogPrice, NewCatalogPrice } from '../domain/catalog-price';
import { Money } from '../domain/money';
import { PriceStartTakenError } from '../domain/price-start-taken.error';
import type { PriceRepository } from '../domain/price.repository';
import { UnknownPriceProviderError } from '../domain/unknown-price-provider.error';

const PRICE_COLUMNS = {
  id: modelPrices.id,
  model: modelPrices.model,
  inputMicroUsdPer1m: modelPrices.inputMicroUsdPer1m,
  outputMicroUsdPer1m: modelPrices.outputMicroUsdPer1m,
  validFrom: modelPrices.validFrom,
  createdAt: modelPrices.createdAt,
};

interface PriceRow {
  readonly id: string;
  readonly model: string;
  readonly inputMicroUsdPer1m: bigint;
  readonly outputMicroUsdPer1m: bigint;
  readonly validFrom: Date;
  readonly createdAt: Date;
}

@Injectable()
export class DrizzlePriceRepository implements PriceRepository {
  constructor(private readonly connection: DatabaseConnection) {}

  async create(price: NewCatalogPrice): Promise<CatalogPrice> {
    const providerId = await this.providerIdOf(price.provider);
    try {
      return toCatalogPrice(price.provider, await this.insert(providerId, price));
    } catch (error) {
      if (isUniqueViolation(error, MODEL_PRICES_START_UNIQUE_INDEX)) {
        throw new PriceStartTakenError();
      }
      throw error;
    }
  }

  async historyInStartOrder(provider: string, model: string): Promise<CatalogPrice[]> {
    const rows = await this.connection.db
      .select(PRICE_COLUMNS)
      .from(modelPrices)
      .innerJoin(providers, eq(providers.id, modelPrices.providerId))
      .where(and(eq(providers.slug, provider), eq(modelPrices.model, model)))
      .orderBy(asc(modelPrices.validFrom));
    return rows.map((row) => toCatalogPrice(provider, row));
  }

  historyOf(provider: string, model: string): Promise<CatalogPrice[]> {
    return this.historyInStartOrder(provider, model);
  }

  private async insert(providerId: string, price: NewCatalogPrice): Promise<PriceRow> {
    const [created] = await this.connection.db
      .insert(modelPrices)
      .values({
        providerId,
        model: price.model,
        inputMicroUsdPer1m: price.inputPerMillionTokens.microUsd,
        outputMicroUsdPer1m: price.outputPerMillionTokens.microUsd,
        validFrom: price.validFrom,
      })
      .returning(PRICE_COLUMNS);
    if (!created) {
      throw new Error('model price insert returned no row');
    }
    return created;
  }

  private async providerIdOf(slug: string): Promise<string> {
    const [provider] = await this.connection.db
      .select({ id: providers.id })
      .from(providers)
      .where(eq(providers.slug, slug));
    if (!provider) {
      throw new UnknownPriceProviderError();
    }
    return provider.id;
  }
}

function toCatalogPrice(provider: string, row: PriceRow): CatalogPrice {
  return {
    id: row.id,
    provider,
    model: row.model,
    inputPerMillionTokens: Money.ofMicroUsd(row.inputMicroUsdPer1m),
    outputPerMillionTokens: Money.ofMicroUsd(row.outputMicroUsdPer1m),
    validFrom: row.validFrom,
    createdAt: row.createdAt,
  };
}
