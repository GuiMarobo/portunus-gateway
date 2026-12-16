import type { Clock } from '../../../shared/domain/clock';
import type { CatalogPrice, NewCatalogPrice } from '../domain/catalog-price';
import { type PricePeriod, toPricePeriods } from '../domain/price-period';
import { startsInThePast } from '../domain/price-start';
import { PriceStartsInThePastError } from '../domain/price-starts-in-the-past.error';
import type { PriceRepository } from '../domain/price.repository';

export interface PriceRegistration extends Omit<NewCatalogPrice, 'validFrom'> {
  readonly validFrom: Date | undefined;
}

export class RegisterPriceUseCase {
  constructor(
    private readonly prices: PriceRepository,
    private readonly clock: Clock,
  ) {}

  async execute({ validFrom, ...price }: PriceRegistration): Promise<PricePeriod> {
    const now = this.clock.now();
    const start = validFrom ?? now;
    if (startsInThePast(start, now)) {
      throw new PriceStartsInThePastError();
    }
    const registered = await this.prices.create({ ...price, validFrom: start });
    return this.periodOf(registered);
  }

  private async periodOf(registered: CatalogPrice): Promise<PricePeriod> {
    const history = await this.prices.historyInStartOrder(registered.provider, registered.model);
    const period = toPricePeriods(history).find(({ price }) => price.id === registered.id);
    return period ?? { price: registered, validUntil: null };
  }
}
