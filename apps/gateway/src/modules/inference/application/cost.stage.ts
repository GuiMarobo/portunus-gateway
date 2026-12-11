import { calculateCost } from '../../pricing/domain/cost';
import { findEffectivePrice } from '../../pricing/domain/effective-price';
import type { PriceCatalog } from '../../pricing/domain/price-catalog';
import { type InferenceAnswer, tokenUsageOf } from '../domain/inference-answer';
import type { InferenceContext } from '../domain/inference-context';
import type { InferenceObserver } from '../domain/inference-observer';
import type { InferenceStage, NextStage } from '../domain/inference-stage';

export class CostStage implements InferenceStage {
  readonly name = 'cost';

  constructor(
    private readonly prices: PriceCatalog,
    private readonly observer: InferenceObserver,
  ) {}

  async handle(context: InferenceContext, next: NextStage): Promise<InferenceAnswer> {
    const answer = await next(context);
    const { provider, model } = answer.target;
    const price = findEffectivePrice(
      await this.prices.historyOf(provider, model),
      context.acceptedAt,
    );
    if (price === undefined) {
      this.observer.priceMissing({ provider, model });
      return answer;
    }
    const { promptTokens, completionTokens } = tokenUsageOf(answer);
    const cost = calculateCost(
      { inputTokens: promptTokens, outputTokens: completionTokens },
      price,
    );
    return { ...answer, cost };
  }
}
