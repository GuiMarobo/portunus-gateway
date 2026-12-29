import { describe, expect, it } from 'vitest';
import type { ModelPrice } from '../../pricing/domain/model-price';
import { Money } from '../../pricing/domain/money';
import type { PriceCatalog } from '../../pricing/domain/price-catalog';
import { ProviderTimeoutError } from '../../providers/domain/provider-timeout.error';
import type { InferenceAnswer } from '../domain/inference-answer';
import type { InferenceContext } from '../domain/inference-context';
import type { InferenceObserver, UnpricedModel } from '../domain/inference-observer';
import type { NextStage } from '../domain/inference-stage';
import { CostStage } from './cost.stage';

const ACCEPTED_AT = new Date('2026-12-02T10:00:00.000Z');

const CONTEXT: InferenceContext = {
  tenant: {
    tenantId: '0199a000-0000-7000-8000-000000000002',
    apiKeyId: '0199a000-0000-7000-8000-000000000001',
    keyPrefix: 'ptn_01234567',
  },
  requestId: 'req-1',
  request: { operation: 'chat', model: 'rapido', messages: [{ role: 'user', content: 'Hi' }] },
  signal: new AbortController().signal,
  acceptedAt: ACCEPTED_AT,
  target: { provider: 'mock', model: 'mock-small' },
};

const ANSWER: InferenceAnswer = {
  operation: 'chat',
  target: { provider: 'mock', model: 'mock-small' },
  completion: {
    content: 'Hello from the provider',
    finishReason: 'stop',
    model: 'mock-small',
    usage: { promptTokens: 12, completionTokens: 5 },
    providerRequestId: 'provider-req-1',
  },
};

function price(inputDollars: string, outputDollars: string, validFrom: string): ModelPrice {
  const input = Money.parseDollars(inputDollars);
  const output = Money.parseDollars(outputDollars);
  if (input === undefined || output === undefined) {
    throw new Error('invalid price in test');
  }
  return {
    inputPerMillionTokens: input,
    outputPerMillionTokens: output,
    validFrom: new Date(validFrom),
  };
}

const PRICE_EFFECTIVE_AT_ACCEPTANCE = price('1', '2', '2026-12-01T00:00:00.000Z');
const PRICE_STARTING_AFTER_ACCEPTANCE = price('3', '5', '2026-12-02T10:00:00.001Z');

class FakePriceCatalog implements PriceCatalog {
  readonly lookups: string[] = [];

  constructor(private readonly histories: ReadonlyMap<string, readonly ModelPrice[]>) {}

  historyOf(provider: string, model: string): Promise<readonly ModelPrice[]> {
    const key = `${provider}/${model}`;
    this.lookups.push(key);
    return Promise.resolve(this.histories.get(key) ?? []);
  }
}

class UnavailablePriceCatalog implements PriceCatalog {
  historyOf(): Promise<readonly ModelPrice[]> {
    return Promise.reject(new Error('price store unavailable'));
  }
}

class RecordingObserver implements InferenceObserver {
  readonly unpricedModels: UnpricedModel[] = [];
  readonly failedPriceLookups: UnpricedModel[] = [];

  completed(): void {
    throw new Error('the cost stage does not report completions');
  }

  providerFailed(): void {
    throw new Error('the cost stage does not report provider failures');
  }

  cancelled(): void {
    throw new Error('the cost stage does not report cancellations');
  }

  priceMissing(model: UnpricedModel): void {
    this.unpricedModels.push(model);
  }

  priceLookupFailed(model: UnpricedModel): void {
    this.failedPriceLookups.push(model);
  }
}

const answering: NextStage = () => Promise.resolve(ANSWER);

function costStage(
  histories: ReadonlyMap<string, readonly ModelPrice[]>,
  observer: InferenceObserver = new RecordingObserver(),
): CostStage {
  return new CostStage(new FakePriceCatalog(histories), observer);
}

describe('CostStage', () => {
  it('prices the answer with the price effective at the acceptance instant, not a later one', async () => {
    const stage = costStage(
      new Map([
        ['mock/mock-small', [PRICE_STARTING_AFTER_ACCEPTANCE, PRICE_EFFECTIVE_AT_ACCEPTANCE]],
      ]),
    );

    const answer = await stage.handle(CONTEXT, answering);

    expect(answer).toMatchObject({
      target: ANSWER.target,
      completion: ANSWER.completion,
      cost: { microUsd: 22n },
    });
  });

  it.each<[string, readonly ModelPrice[]]>([
    ['without any price', []],
    ['whose only price starts after the acceptance instant', [PRICE_STARTING_AFTER_ACCEPTANCE]],
  ])(
    'answers a model %s unchanged and without cost, warning with the provider and model',
    async (_case, history) => {
      const observer = new RecordingObserver();
      const stage = costStage(new Map([['mock/mock-small', history]]), observer);

      const answer = await stage.handle(CONTEXT, answering);

      expect(answer).toEqual(ANSWER);
      expect(answer).not.toHaveProperty('cost');
      expect(observer.unpricedModels).toEqual([{ provider: 'mock', model: 'mock-small' }]);
    },
  );

  it('answers unchanged and without cost when the price lookup fails, warning with the provider and model', async () => {
    const observer = new RecordingObserver();
    const stage = new CostStage(new UnavailablePriceCatalog(), observer);

    const answer = await stage.handle(CONTEXT, answering);

    expect(answer).toEqual(ANSWER);
    expect(answer).not.toHaveProperty('cost');
    expect(observer.failedPriceLookups).toEqual([{ provider: 'mock', model: 'mock-small' }]);
    expect(observer.unpricedModels).toEqual([]);
  });

  it('lets a provider error rise through without looking up a price or warning', async () => {
    const timeout = new ProviderTimeoutError();
    const catalog = new FakePriceCatalog(
      new Map([['mock/mock-small', [PRICE_EFFECTIVE_AT_ACCEPTANCE]]]),
    );
    const observer = new RecordingObserver();

    await expect(
      new CostStage(catalog, observer).handle(CONTEXT, () => Promise.reject(timeout)),
    ).rejects.toBe(timeout);
    expect(catalog.lookups).toEqual([]);
    expect(observer.unpricedModels).toEqual([]);
  });
});
