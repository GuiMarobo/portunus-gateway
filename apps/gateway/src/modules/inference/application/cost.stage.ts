import { calculateCost } from '../../pricing/domain/cost';
import { findEffectivePrice } from '../../pricing/domain/effective-price';
import type { ModelPrice } from '../../pricing/domain/model-price';
import type { Money } from '../../pricing/domain/money';
import type { PriceCatalog } from '../../pricing/domain/price-catalog';
import type { ProviderTokenUsage } from '../../providers/domain/llm-provider';
import type { AliasTarget } from '../../routing/domain/model-alias';
import type { ChatStreamEnd, ChatStreamEvent } from '../domain/chat-stream';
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
      return {
        ...answer,
        events: this.pricedEvents(answer.events, answer.target, context.acceptedAt),
      };
    }
    const price = await this.priceAt(answer.target, context.acceptedAt);
    if (price === undefined) {
      return answer;
    }
    return { ...answer, cost: costOf(tokenUsageOf(answer), price) };
  }

  private async *pricedEvents(
    events: AsyncIterable<ChatStreamEvent>,
    target: AliasTarget,
    acceptedAt: Date,
  ): AsyncGenerator<ChatStreamEvent, void, undefined> {
    for await (const event of events) {
      yield event.kind === 'end' ? await this.pricedEnd(event, target, acceptedAt) : event;
    }
  }

  private async pricedEnd(
    end: ChatStreamEnd,
    target: AliasTarget,
    acceptedAt: Date,
  ): Promise<ChatStreamEnd> {
    if (end.usage === undefined) {
      return end;
    }
    const price = await this.priceAt(target, acceptedAt);
    return price === undefined ? end : { ...end, cost: costOf(end.usage, price) };
  }

  private async priceAt(
    { provider, model }: AliasTarget,
    acceptedAt: Date,
  ): Promise<ModelPrice | undefined> {
    const history = await this.historyOrUndefined(provider, model);
    if (history === undefined) {
      this.observer.priceLookupFailed({ provider, model });
      return undefined;
    }
    const price = findEffectivePrice(history, acceptedAt);
    if (price === undefined) {
      this.observer.priceMissing({ provider, model });
    }
    return price;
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

function costOf({ promptTokens, completionTokens }: ProviderTokenUsage, price: ModelPrice): Money {
  return calculateCost({ inputTokens: promptTokens, outputTokens: completionTokens }, price);
}
