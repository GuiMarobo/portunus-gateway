import type { Clock } from '../../../shared/domain/clock';
import type { CatalogPrice, NewCatalogPrice } from '../domain/catalog-price';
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

  execute({ validFrom, ...price }: PriceRegistration): Promise<CatalogPrice> {
    const now = this.clock.now();
    const start = validFrom ?? now;
    if (startsInThePast(start, now)) {
      return Promise.reject(new PriceStartsInThePastError());
    }
    return this.prices.create({ ...price, validFrom: start });
  }
}
