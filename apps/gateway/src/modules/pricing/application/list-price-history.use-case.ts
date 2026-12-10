import { type PricePeriod, toPricePeriods } from '../domain/price-period';
import type { PriceRepository } from '../domain/price.repository';

export class ListPriceHistoryUseCase {
  constructor(private readonly prices: PriceRepository) {}

  async execute(provider: string, model: string): Promise<PricePeriod[]> {
    return toPricePeriods(await this.prices.historyInStartOrder(provider, model));
  }
}
