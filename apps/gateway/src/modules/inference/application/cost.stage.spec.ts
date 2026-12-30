import { describe, expect, it } from 'vitest';
import type { ModelPrice } from '../../pricing/domain/model-price';
import { Money } from '../../pricing/domain/money';
import type { PriceCatalog } from '../../pricing/domain/price-catalog';
import { ProviderTimeoutError } from '../../providers/domain/provider-timeout.error';
import type { ChatStreamEvent } from '../domain/chat-stream';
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

  streamFailed(): void {
    throw new Error('the cost stage does not report stream failures');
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

  streamUsageMissing(): void {
    throw new Error('the cost stage does not report missing stream usage');
  }
}

const answering: NextStage = () => Promise.resolve(ANSWER);

const STREAM_CONTEXT: InferenceContext = {
  ...CONTEXT,
  request: {
    operation: 'chat-stream',
    model: 'rapido',
    messages: [{ role: 'user', content: 'Hi' }],
  },
};

const HELLO_DELTAS: readonly ChatStreamEvent[] = [
  { kind: 'content-delta', content: 'Hel' },
  { kind: 'content-delta', content: 'lo!' },
];

const END_WITH_USAGE: ChatStreamEvent = {
  kind: 'end',
  finishReason: 'stop',
  usage: { promptTokens: 12, completionTokens: 5 },
};

const END_WITHOUT_USAGE: ChatStreamEvent = { kind: 'end', finishReason: 'stop', usage: undefined };

class RecordedSequence implements AsyncIterable<ChatStreamEvent> {
  reads = 0;

  constructor(private readonly events: readonly ChatStreamEvent[]) {}

  async *[Symbol.asyncIterator](): AsyncGenerator<ChatStreamEvent, void, undefined> {
    for (const event of this.events) {
      this.reads += 1;
      yield await Promise.resolve(event);
    }
  }
}

function streamingAnswer(events: AsyncIterable<ChatStreamEvent>): NextStage {
  return () =>
    Promise.resolve({
      operation: 'chat-stream',
      target: { provider: 'mock', model: 'mock-small' },
      providerRequestId: 'provider-req-1',
      events,
    });
}

function streamedEventsOf(answer: InferenceAnswer): AsyncIterable<ChatStreamEvent> {
  if (answer.operation !== 'chat-stream') {
    throw new Error('the stage answered a stream with another operation');
  }
  return answer.events;
}

async function allOf(events: AsyncIterable<ChatStreamEvent>): Promise<ChatStreamEvent[]> {
  const collected: ChatStreamEvent[] = [];
  for await (const event of events) {
    collected.push(event);
  }
  return collected;
}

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

  describe('on a streamed chat', () => {
    const MISSING_PRICE = [{ provider: 'mock', model: 'mock-small' }];

    it('passes the content through in order, reading one event per event read, and prices the terminal event at the acceptance instant', async () => {
      const source = new RecordedSequence([...HELLO_DELTAS, END_WITH_USAGE]);
      const stage = costStage(
        new Map([
          ['mock/mock-small', [PRICE_STARTING_AFTER_ACCEPTANCE, PRICE_EFFECTIVE_AT_ACCEPTANCE]],
        ]),
      );

      const answer = await stage.handle(STREAM_CONTEXT, streamingAnswer(source));
      const reader = streamedEventsOf(answer)[Symbol.asyncIterator]();

      expect(await reader.next()).toEqual({ done: false, value: HELLO_DELTAS[0] });
      expect(source.reads).toBe(1);
      expect(await reader.next()).toEqual({ done: false, value: HELLO_DELTAS[1] });
      expect(source.reads).toBe(2);
      const end = await reader.next();
      expect(end).toMatchObject({ done: false, value: END_WITH_USAGE });
      expect(end.value).toMatchObject({ cost: { microUsd: 22n } });
      expect(await reader.next()).toEqual({ done: true, value: undefined });
    });

    it.each<[string, PriceCatalog, ChatStreamEvent, UnpricedModel[], UnpricedModel[]]>([
      [
        'the provider sent no usage, without looking up a price or warning',
        new UnavailablePriceCatalog(),
        END_WITHOUT_USAGE,
        [],
        [],
      ],
      [
        'the model has no price, warning that the price is missing',
        new FakePriceCatalog(new Map()),
        END_WITH_USAGE,
        MISSING_PRICE,
        [],
      ],
      [
        'the only price starts after the acceptance instant, warning that the price is missing',
        new FakePriceCatalog(new Map([['mock/mock-small', [PRICE_STARTING_AFTER_ACCEPTANCE]]])),
        END_WITH_USAGE,
        MISSING_PRICE,
        [],
      ],
      [
        'the price lookup fails, warning that the lookup failed',
        new UnavailablePriceCatalog(),
        END_WITH_USAGE,
        [],
        MISSING_PRICE,
      ],
    ])(
      'ends the stream with an unknown cost and no error when %s',
      async (_case, catalog, end, unpricedModels, failedPriceLookups) => {
        const observer = new RecordingObserver();
        const events = [...HELLO_DELTAS, end];

        const answer = await new CostStage(catalog, observer).handle(
          STREAM_CONTEXT,
          streamingAnswer(new RecordedSequence(events)),
        );

        const delivered = await allOf(streamedEventsOf(answer));
        expect(delivered).toEqual(events);
        expect(delivered.at(-1)).not.toHaveProperty('cost');
        expect(observer.unpricedModels).toEqual(unpricedModels);
        expect(observer.failedPriceLookups).toEqual(failedPriceLookups);
      },
    );
  });
});
