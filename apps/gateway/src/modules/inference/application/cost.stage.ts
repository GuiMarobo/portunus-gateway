import { calculateCost } from '../../pricing/domain/cost';
import { findEffectivePrice } from '../../pricing/domain/effective-price';
import type { ModelPrice } from '../../pricing/domain/model-price';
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
    if (answer.operation === 'chat-stream') {
      return answer;
    }
    const { provider, model } = answer.target;
    const history = await this.historyOrUndefined(provider, model);
    if (history === undefined) {
      this.observer.priceLookupFailed({ provider, model });
      return answer;
    }
    const price = findEffectivePrice(history, context.acceptedAt);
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

  private async historyOrUndefined(
    provider: string,
    model: string,
  ): Promise<readonly ModelPrice[] | undefined> {
    try {
      return await this.prices.historyOf(provider, model);
    } catch {
      return undefined;
    }
  }
}
