import { describe, expect, it } from 'vitest';
import { FixedClock } from '../../../testing/fixed-clock';
import type { PriceCatalog } from '../../pricing/domain/price-catalog';
import type {
  LlmProvider,
  ProviderCallContext,
  ProviderChatStream,
  ProviderCompletion,
  ProviderEmbeddings,
  ProviderStreamEvent,
} from '../../providers/domain/llm-provider';
import type { AliasCatalog } from '../../routing/domain/alias-catalog';
import type { ChatRequest } from '../domain/chat-request';
import type { ChatStreamEvent } from '../domain/chat-stream';
import type { InferenceInput } from '../domain/inference-context';
import type { InferenceObserver } from '../domain/inference-observer';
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

interface ReceivedCall {
  readonly request: ChatRequest;
  readonly context: ProviderCallContext;
}

class FakeStreamingProvider implements LlmProvider {
  readonly received: ReceivedCall[] = [];

  constructor(private readonly events: readonly ProviderStreamEvent[]) {}

  chat(): Promise<ProviderCompletion> {
    return Promise.reject(new Error('a streamed chat request reached the synchronous method'));
  }

  chatStream(request: ChatRequest, context: ProviderCallContext): Promise<ProviderChatStream> {
    this.received.push({ request, context });
    return Promise.resolve({
      model: 'gpt-4o-2024-08-06',
      providerRequestId: 'provider-req-1',
      events: inSequence(this.events),
    });
  }

  embed(): Promise<ProviderEmbeddings> {
    return Promise.reject(new Error('a streamed chat request reached the embeddings method'));
  }
}

async function* inSequence<T>(items: readonly T[]): AsyncGenerator<T, void, undefined> {
  for (const item of items) {
    yield await Promise.resolve(item);
  }
}

class RecordingObserver implements InferenceObserver {
  readonly reports: string[] = [];

  completed(): void {
    this.reports.push('completed');
  }

  providerFailed(): void {
    this.reports.push('providerFailed');
  }

  cancelled(): void {
    this.reports.push('cancelled');
  }

  priceMissing(): void {
    this.reports.push('priceMissing');
  }

  priceLookupFailed(): void {
    this.reports.push('priceLookupFailed');
  }
}

const STAGE_FAILURE = new Error('a stage failed on the way back');

const NO_PRICES: PriceCatalog = { historyOf: () => Promise.resolve([]) };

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

function streamChat(
  provider: LlmProvider,
  observer: InferenceObserver = new RecordingObserver(),
  stagesBeforeRouter: readonly InferenceStage[] = [],
): StreamChatUseCase {
  const clock = new FixedClock(NOW);
  const pipeline = new InferencePipeline([
    ...stagesBeforeRouter,
    new RouterStage(ALIASES),
    new CostStage(NO_PRICES, observer),
    new ProviderStage({ isConfigured: () => true, get: () => provider }),
  ]);
  return new StreamChatUseCase(
    new InferenceRunner(pipeline, clock, { nowMs: () => 0 }, observer),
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

    const stream = await streamChat(new FakeStreamingProvider(HELLO_WITH_USAGE), observer).execute(
      INPUT,
    );

    expect(stream.model).toBe('gpt-4o');
    expect(observer.reports).toEqual([]);
  });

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
      streamChat(provider, observer, [failingAfterTheProvider]).execute(INPUT),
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
