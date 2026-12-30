import { describe, expect, it } from 'vitest';
import type { MonotonicClock } from '../../../shared/domain/monotonic-clock';
import { FixedClock } from '../../../testing/fixed-clock';
import { SettableMonotonicClock } from '../../../testing/settable-monotonic-clock';
import { Money } from '../../pricing/domain/money';
import type { PriceCatalog } from '../../pricing/domain/price-catalog';
import type {
  LlmProvider,
  ProviderCallContext,
  ProviderChatStream,
  ProviderCompletion,
  ProviderEmbeddings,
  ProviderStreamEvent,
} from '../../providers/domain/llm-provider';
import { ProviderNetworkError } from '../../providers/domain/provider-network.error';
import { ProviderError } from '../../providers/domain/provider.error';
import type { AliasCatalog } from '../../routing/domain/alias-catalog';
import type { ChatRequest } from '../domain/chat-request';
import type { ChatStreamEvent } from '../domain/chat-stream';
import { InferenceCancelledError } from '../domain/inference-cancelled.error';
import type { InferenceInput } from '../domain/inference-context';
import type {
  CancelledInference,
  CompletedInference,
  FailedStream,
  InferenceObserver,
  UnpricedModel,
} from '../domain/inference-observer';
import type { InferenceStage } from '../domain/inference-stage';
import { CostStage } from './cost.stage';
import { InferencePipeline } from './inference-pipeline';
import { InferenceRunner } from './inference-runner';
import { ProviderStage } from './provider.stage';
import { RouterStage } from './router.stage';
import { StreamChatUseCase } from './stream-chat.use-case';

const NOW = new Date('2026-12-02T10:00:00.999Z');
const NOW_UNIX_SECONDS = 1796205600;
const ASCENDING_BYTES = Uint8Array.from({ length: 24 }, (_, index) => index);

const INPUT: InferenceInput<ChatRequest> = {
  tenant: {
    tenantId: '0199a000-0000-7000-8000-000000000002',
    apiKeyId: '0199a000-0000-7000-8000-000000000001',
    keyPrefix: 'ptn_01234567',
  },
  requestId: '0199a000-0000-7000-8000-0000000000aa',
  request: { model: 'inteligente', messages: [{ role: 'user', content: 'Say hello' }] },
  signal: new AbortController().signal,
};

const HELLO_WITHOUT_USAGE: readonly ProviderStreamEvent[] = [
  { kind: 'content-delta', content: '' },
  { kind: 'content-delta', content: 'Hel' },
  { kind: 'content-delta', content: 'lo!' },
  { kind: 'finish', finishReason: 'length' },
];

const HELLO_WITH_USAGE: readonly ProviderStreamEvent[] = [
  ...HELLO_WITHOUT_USAGE,
  { kind: 'usage', usage: { promptTokens: 12, completionTokens: 5 } },
];

const MID_STREAM_FAILURE = new ProviderNetworkError();

const UNTIL_THE_CALLER_ABORTS = Symbol('until the caller aborts');

type ScriptedStreamEvent = ProviderStreamEvent | ProviderError | typeof UNTIL_THE_CALLER_ABORTS;

const HELLO_CUT_AFTER_TWO_DELTAS: readonly ScriptedStreamEvent[] = [
  { kind: 'content-delta', content: '' },
  { kind: 'content-delta', content: 'Hel' },
  { kind: 'content-delta', content: 'lo!' },
  MID_STREAM_FAILURE,
];

const HELLO_THEN_WAITING_FOR_THE_CALLER: readonly ScriptedStreamEvent[] = [
  { kind: 'content-delta', content: '' },
  { kind: 'content-delta', content: 'Hel' },
  { kind: 'content-delta', content: 'lo!' },
  UNTIL_THE_CALLER_ABORTS,
  { kind: 'finish', finishReason: 'stop' },
  { kind: 'usage', usage: { promptTokens: 12, completionTokens: 5 } },
];

interface ReceivedCall {
  readonly request: ChatRequest;
  readonly context: ProviderCallContext;
}

interface Pacing {
  readonly clock: SettableMonotonicClock;
  readonly openingMs: number;
  readonly msBeforeEachEvent: readonly number[];
}

class FakeStreamingProvider implements LlmProvider {
  readonly received: ReceivedCall[] = [];

  constructor(
    private readonly events: readonly ScriptedStreamEvent[],
    private readonly pacing?: Pacing,
  ) {}

  chat(): Promise<ProviderCompletion> {
    return Promise.reject(new Error('a streamed chat request reached the synchronous method'));
  }

  chatStream(request: ChatRequest, context: ProviderCallContext): Promise<ProviderChatStream> {
    this.received.push({ request, context });
    this.pacing?.clock.advanceMs(this.pacing.openingMs);
    return Promise.resolve({
      model: 'gpt-4o-2024-08-06',
      providerRequestId: 'provider-req-1',
      events: inSequence(this.events, context.signal, this.pacing),
    });
  }

  embed(): Promise<ProviderEmbeddings> {
    return Promise.reject(new Error('a streamed chat request reached the embeddings method'));
  }
}

async function* inSequence(
  items: readonly ScriptedStreamEvent[],
  signal: AbortSignal,
  pacing: Pacing | undefined,
): AsyncGenerator<ProviderStreamEvent, void, undefined> {
  for (const [index, item] of items.entries()) {
    pacing?.clock.advanceMs(pacing.msBeforeEachEvent[index] ?? 0);
    if (item instanceof ProviderError) {
      throw item;
    }
    if (item === UNTIL_THE_CALLER_ABORTS) {
      await abortOf(signal);
      continue;
    }
    yield await Promise.resolve(item);
  }
}

function abortOf(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    const rejectAsAborted = (): void => {
      reject(new DOMException('This operation was aborted', 'AbortError'));
    };
    if (signal.aborted) {
      rejectAsAborted();
      return;
    }
    signal.addEventListener('abort', rejectAsAborted, { once: true });
  });
}

class RecordingObserver implements InferenceObserver {
  readonly reports: string[] = [];
  readonly completions: CompletedInference[] = [];
  readonly streamsWithoutUsage: UnpricedModel[] = [];
  readonly failedStreams: FailedStream[] = [];
  readonly cancellations: CancelledInference[] = [];

  completed(inference: CompletedInference): void {
    this.reports.push('completed');
    this.completions.push(inference);
  }

  providerFailed(): void {
    this.reports.push('providerFailed');
  }

  streamFailed(failure: FailedStream): void {
    this.reports.push('streamFailed');
    this.failedStreams.push(failure);
  }

  cancelled(cancellation: CancelledInference): void {
    this.reports.push('cancelled');
    this.cancellations.push(cancellation);
  }

  priceMissing(): void {
    this.reports.push('priceMissing');
  }

  priceLookupFailed(): void {
    this.reports.push('priceLookupFailed');
  }

  streamUsageMissing(model: UnpricedModel): void {
    this.reports.push('streamUsageMissing');
    this.streamsWithoutUsage.push(model);
  }
}

const STAGE_FAILURE = new Error('a stage failed on the way back');

const NO_PRICES: PriceCatalog = { historyOf: () => Promise.resolve([]) };

const ONE_AND_TWO_DOLLARS_PER_MILLION: PriceCatalog = {
  historyOf: () =>
    Promise.resolve([
      {
        inputPerMillionTokens: Money.ofMicroUsd(1_000_000n),
        outputPerMillionTokens: Money.ofMicroUsd(2_000_000n),
        validFrom: new Date('2026-12-01T00:00:00.000Z'),
      },
    ]),
};

const ALIASES: AliasCatalog = {
  targetsOf: () => Promise.resolve([{ provider: 'openai', model: 'gpt-4o' }]),
};

const failingAfterTheProvider: InferenceStage = {
  name: 'failing-after-the-provider',
  handle: async (context, next) => {
    await next(context);
    throw STAGE_FAILURE;
  },
};

interface StreamChatOptions {
  readonly observer?: InferenceObserver;
  readonly stagesBeforeRouter?: readonly InferenceStage[];
  readonly prices?: PriceCatalog;
  readonly monotonicClock?: MonotonicClock;
}

function streamChat(
  provider: LlmProvider,
  {
    observer = new RecordingObserver(),
    stagesBeforeRouter = [],
    prices = NO_PRICES,
    monotonicClock = new SettableMonotonicClock(),
  }: StreamChatOptions = {},
): StreamChatUseCase {
  const clock = new FixedClock(NOW);
  const pipeline = new InferencePipeline([
    ...stagesBeforeRouter,
    new RouterStage(ALIASES),
    new CostStage(prices, observer),
    new ProviderStage({ isConfigured: () => true, get: () => provider }),
  ]);
  return new StreamChatUseCase(
    new InferenceRunner(pipeline, clock, monotonicClock, observer),
    clock,
    { bytes: (size) => ASCENDING_BYTES.subarray(0, size) },
  );
}

async function allOf(events: AsyncIterable<ChatStreamEvent>): Promise<ChatStreamEvent[]> {
  const collected: ChatStreamEvent[] = [];
  for await (const event of events) {
    collected.push(event);
  }
  return collected;
}

describe('StreamChatUseCase', () => {
  it.each([
    ['with the token usage', HELLO_WITH_USAGE, { promptTokens: 12, completionTokens: 5 }],
    ['without usage when the provider sent none', HELLO_WITHOUT_USAGE, undefined],
  ])(
    'identifies the stream once and delivers the text in order, ended by one terminal event %s',
    async (_case, providerEvents, usage) => {
      const provider = new FakeStreamingProvider(providerEvents);

      const stream = await streamChat(provider).execute(INPUT);

      expect(stream).toMatchObject({
        id: 'chatcmpl-0123456789ABCDEFGHIJKLMN',
        created: NOW_UNIX_SECONDS,
        model: 'gpt-4o',
        provider: 'openai',
      });
      expect(await allOf(stream.events)).toEqual([
        { kind: 'content-delta', content: 'Hel' },
        { kind: 'content-delta', content: 'lo!' },
        { kind: 'end', finishReason: 'length', usage },
      ]);
      expect(provider.received.map(({ request }) => request.model)).toEqual(['gpt-4o']);
    },
  );

  it('reports neither a completion nor a missing price when the stream is only open', async () => {
    const observer = new RecordingObserver();

    const stream = await streamChat(new FakeStreamingProvider(HELLO_WITH_USAGE), {
      observer,
    }).execute(INPUT);

    expect(stream.model).toBe('gpt-4o');
    expect(observer.reports).toEqual([]);
  });

  it('reports one streamed completion once the stream is read to its end, timing the first token at the first delta with text', async () => {
    const clock = new SettableMonotonicClock();
    const observer = new RecordingObserver();
    const provider = new FakeStreamingProvider(HELLO_WITH_USAGE, {
      clock,
      openingMs: 40,
      msBeforeEachEvent: [10, 50, 30, 15, 5],
    });
    const stream = await streamChat(provider, {
      observer,
      prices: ONE_AND_TWO_DOLLARS_PER_MILLION,
      monotonicClock: clock,
    }).execute(INPUT);

    await allOf(stream.events);

    expect(observer.reports).toEqual(['completed']);
    expect(observer.completions).toMatchObject([
      {
        operation: 'chat-stream',
        stream: true,
        alias: 'inteligente',
        provider: 'openai',
        model: 'gpt-4o',
        durationMs: 150,
        timeToFirstTokenMs: 100,
        promptTokens: 12,
        completionTokens: 5,
        providerRequestId: 'provider-req-1',
        cost: { microUsd: 22n },
      },
    ]);
  });

  it('warns that the usage is missing and reports the completion with unknown tokens and cost, without a missing price', async () => {
    const observer = new RecordingObserver();
    const stream = await streamChat(new FakeStreamingProvider(HELLO_WITHOUT_USAGE), {
      observer,
      prices: ONE_AND_TWO_DOLLARS_PER_MILLION,
    }).execute(INPUT);

    await allOf(stream.events);

    expect(observer.reports).toEqual(['streamUsageMissing', 'completed']);
    expect(observer.streamsWithoutUsage).toEqual([{ provider: 'openai', model: 'gpt-4o' }]);
    expect(observer.completions).toMatchObject([
      { stream: true, promptTokens: undefined, completionTokens: undefined, cost: undefined },
    ]);
  });

  it('delivers the text read before a provider failure in the middle, then the failure, reporting the stream failure instead of a completion', async () => {
    const clock = new SettableMonotonicClock();
    const observer = new RecordingObserver();
    const provider = new FakeStreamingProvider(HELLO_CUT_AFTER_TWO_DELTAS, {
      clock,
      openingMs: 40,
      msBeforeEachEvent: [10, 50, 30, 15],
    });
    const stream = await streamChat(provider, {
      observer,
      prices: ONE_AND_TWO_DOLLARS_PER_MILLION,
      monotonicClock: clock,
    }).execute(INPUT);
    const delivered: ChatStreamEvent[] = [];

    const failure = await (async () => {
      for await (const event of stream.events) {
        delivered.push(event);
      }
    })().then(
      () => undefined,
      (rejection: unknown) => rejection,
    );

    expect(delivered).toEqual([
      { kind: 'content-delta', content: 'Hel' },
      { kind: 'content-delta', content: 'lo!' },
    ]);
    expect(failure).toBe(MID_STREAM_FAILURE);
    expect(observer.reports).toEqual(['streamFailed']);
    expect(observer.failedStreams).toEqual([
      {
        operation: 'chat-stream',
        alias: 'inteligente',
        provider: 'openai',
        model: 'gpt-4o',
        failureKind: 'network',
        durationMs: 145,
        deliveredChunks: 2,
        providerRequestId: 'provider-req-1',
      },
    ]);
  });

  it('reports no completion when the reader leaves the stream before its end', async () => {
    const observer = new RecordingObserver();
    const stream = await streamChat(new FakeStreamingProvider(HELLO_WITH_USAGE), {
      observer,
      prices: ONE_AND_TWO_DOLLARS_PER_MILLION,
    }).execute(INPUT);
    const reader = stream.events[Symbol.asyncIterator]();

    expect(await reader.next()).toEqual({
      done: false,
      value: { kind: 'content-delta', content: 'Hel' },
    });
    await reader.return?.();

    expect(observer.reports).toEqual([]);
  });

  type StreamReader = AsyncIterator<ChatStreamEvent>;

  it.each<[string, (reader: StreamReader) => Promise<unknown>, unknown, number]>([
    [
      'while the provider is still generating',
      (reader) =>
        reader.next().then(
          () => undefined,
          (rejection: unknown) => rejection,
        ),
      expect.any(InferenceCancelledError),
      2,
    ],
    [
      'and the reader leaves the stream',
      async (reader) => reader.return?.(),
      { done: true, value: undefined },
      1,
    ],
  ])(
    'reports a cancellation with the chunks delivered, and neither a completion, a stream failure nor a missing price, when the caller aborts %s',
    async (_case, leave, outcome, deliveredChunks) => {
      const clock = new SettableMonotonicClock();
      const caller = new AbortController();
      const observer = new RecordingObserver();
      const provider = new FakeStreamingProvider(HELLO_THEN_WAITING_FOR_THE_CALLER, {
        clock,
        openingMs: 40,
        msBeforeEachEvent: [10, 50, 30],
      });
      const stream = await streamChat(provider, { observer, monotonicClock: clock }).execute({
        ...INPUT,
        signal: caller.signal,
      });
      const reader = stream.events[Symbol.asyncIterator]();
      await reader.next();
      await reader.next();
      clock.advanceMs(20);

      caller.abort();

      expect(await leave(reader)).toEqual(outcome);
      expect(observer.reports).toEqual(['cancelled']);
      expect(observer.cancellations).toEqual([
        { operation: 'chat-stream', alias: 'inteligente', durationMs: 150, deliveredChunks },
      ]);
    },
  );

  it('aborts the provider call when the stream is closed before its first event is read', async () => {
    const provider = new FakeStreamingProvider(HELLO_WITH_USAGE);
    const stream = await streamChat(provider).execute(INPUT);
    expect(provider.received.map(({ context }) => context.signal.aborted)).toEqual([false]);

    stream.close();

    expect(provider.received.map(({ context }) => context.signal.aborted)).toEqual([true]);
  });

  it('aborts the provider call when a stage fails after the stream was opened', async () => {
    const provider = new FakeStreamingProvider(HELLO_WITH_USAGE);
    const observer = new RecordingObserver();

    await expect(
      streamChat(provider, { observer, stagesBeforeRouter: [failingAfterTheProvider] }).execute(
        INPUT,
      ),
    ).rejects.toBe(STAGE_FAILURE);

    expect(provider.received.map(({ context }) => context.signal.aborted)).toEqual([true]);
    expect(observer.reports).toEqual([]);
  });

  it('aborts the provider call when the caller leaves', async () => {
    const caller = new AbortController();
    const provider = new FakeStreamingProvider(HELLO_WITH_USAGE);
    await streamChat(provider).execute({ ...INPUT, signal: caller.signal });

    caller.abort();

    expect(provider.received.map(({ context }) => context.signal.aborted)).toEqual([true]);
  });
});
