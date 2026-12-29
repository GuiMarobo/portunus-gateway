import { describe, expect, it } from 'vitest';
import type {
  LlmProvider,
  ProviderCallContext,
  ProviderChatStream,
  ProviderCompletion,
  ProviderEmbeddings,
} from '../../providers/domain/llm-provider';
import { ProviderInvalidResponseError } from '../../providers/domain/provider-invalid-response.error';
import { ProviderNetworkError } from '../../providers/domain/provider-network.error';
import { ProviderStatusError } from '../../providers/domain/provider-status.error';
import { ProviderTimeoutError } from '../../providers/domain/provider-timeout.error';
import type { ProviderError } from '../../providers/domain/provider.error';
import type { ProviderRegistry } from '../../providers/domain/provider-registry';
import type { AliasCatalog } from '../../routing/domain/alias-catalog';
import type { AliasTarget } from '../../routing/domain/model-alias';
import type { ChatRequest } from '../domain/chat-request';
import type { InferenceContext, InferenceInput } from '../domain/inference-context';
import type { InferenceStage } from '../domain/inference-stage';
import { InferenceCancelledError } from '../domain/inference-cancelled.error';
import type {
  CancelledInference,
  CompletedInference,
  FailedProviderCall,
  InferenceObserver,
} from '../domain/inference-observer';
import type { MonotonicClock } from '../../../shared/domain/monotonic-clock';
import { FixedClock } from '../../../testing/fixed-clock';
import { Money } from '../../pricing/domain/money';
import type { PriceCatalog } from '../../pricing/domain/price-catalog';
import { CompleteChatUseCase } from './complete-chat.use-case';
import { CostStage } from './cost.stage';
import { InferencePipeline } from './inference-pipeline';
import { InferenceRunner } from './inference-runner';
import { ProviderStage } from './provider.stage';
import { RouterStage } from './router.stage';

const NOW = new Date('2026-12-02T10:00:00.999Z');
const NOW_UNIX_SECONDS = 1796205600;
const ASCENDING_BYTES = Uint8Array.from({ length: 24 }, (_, index) => index);
const fixedRandom = { bytes: (size: number) => ASCENDING_BYTES.subarray(0, size) };

const REQUEST: ChatRequest = {
  model: 'inteligente',
  messages: [{ role: 'user', content: 'Say hello' }],
  temperature: 0.2,
};

const INPUT: InferenceInput<ChatRequest> = {
  tenant: {
    tenantId: '0199a000-0000-7000-8000-000000000002',
    apiKeyId: '0199a000-0000-7000-8000-000000000001',
    keyPrefix: 'ptn_01234567',
  },
  requestId: '0199a000-0000-7000-8000-0000000000aa',
  request: REQUEST,
  signal: new AbortController().signal,
};

const PROVIDER_ANSWER: ProviderCompletion = {
  content: 'Hello!',
  finishReason: 'length',
  model: 'gpt-4o-2024-08-06',
  usage: { promptTokens: 12, completionTokens: 5 },
  providerRequestId: 'provider-req-1',
};

interface ReceivedCall {
  readonly request: ChatRequest;
  readonly context: ProviderCallContext;
}

class FakeProvider implements LlmProvider {
  readonly received: ReceivedCall[] = [];

  constructor(private readonly outcome: () => Promise<ProviderCompletion>) {}

  chat(request: ChatRequest, context: ProviderCallContext): Promise<ProviderCompletion> {
    this.received.push({ request, context });
    return this.outcome();
  }

  chatStream(): Promise<ProviderChatStream> {
    return Promise.reject(new Error('a synchronous chat request reached the stream method'));
  }

  embed(): Promise<ProviderEmbeddings> {
    return Promise.reject(new Error('a chat request reached the embeddings method'));
  }
}

const PIPELINE_STARTED_AT_MS = 1000.25;
const PIPELINE_FINISHED_AT_MS = 1250.75;

class SteppingMonotonicClock implements MonotonicClock {
  private readonly readings = [PIPELINE_STARTED_AT_MS, PIPELINE_FINISHED_AT_MS];

  nowMs(): number {
    const reading = this.readings.shift();
    if (reading === undefined) {
      throw new Error('monotonic clock read more than twice');
    }
    return reading;
  }
}

class RecordingObserver implements InferenceObserver {
  readonly completions: CompletedInference[] = [];
  readonly providerFailures: FailedProviderCall[] = [];
  readonly cancellations: CancelledInference[] = [];

  completed(inference: CompletedInference): void {
    this.completions.push(inference);
  }

  providerFailed(failure: FailedProviderCall): void {
    this.providerFailures.push(failure);
  }

  streamFailed(): void {
    throw new Error('a synchronous chat does not report stream failures');
  }

  cancelled(cancellation: CancelledInference): void {
    this.cancellations.push(cancellation);
  }

  priceMissing(): void {
    return;
  }

  priceLookupFailed(): void {
    return;
  }

  streamUsageMissing(): void {
    return;
  }
}

const NO_PRICES: PriceCatalog = { historyOf: () => Promise.resolve([]) };

function catalogPricingFirstTarget(): PriceCatalog {
  const input = Money.parseDollars('1');
  const output = Money.parseDollars('2');
  if (input === undefined || output === undefined) {
    throw new Error('invalid price in test');
  }
  const history = [
    {
      inputPerMillionTokens: input,
      outputPerMillionTokens: output,
      validFrom: new Date('2026-12-01T00:00:00.000Z'),
    },
  ];
  return {
    historyOf: (provider, model) =>
      Promise.resolve(provider === 'openai' && model === 'gpt-4o' ? history : []),
  };
}

function contextRecorder(seen: InferenceContext[]): InferenceStage {
  return {
    name: 'context-recorder',
    handle: (context, next) => {
      seen.push(context);
      return next(context);
    },
  };
}

const ALIASES: ReadonlyMap<string, readonly AliasTarget[]> = new Map([
  [
    'inteligente',
    [
      { provider: 'openai', model: 'gpt-4o' },
      { provider: 'mock', model: 'mock-large' },
    ],
  ],
]);

const aliasCatalog: AliasCatalog = {
  targetsOf: (aliasName) => Promise.resolve(ALIASES.get(aliasName)),
};

function registryWithFirstTargetProvider(provider: LlmProvider): ProviderRegistry {
  const providerOutsideTheFirstTarget = new FakeProvider(() =>
    Promise.reject(new Error('routed to a provider outside the first target')),
  );
  const providers = new Map([
    ['openai', provider],
    ['mock', providerOutsideTheFirstTarget],
  ]);
  return {
    isConfigured: (slug) => providers.has(slug),
    get: (slug) => {
      const configured = providers.get(slug);
      if (configured === undefined) {
        throw new Error(`provider ${slug} is not configured in this test`);
      }
      return configured;
    },
  };
}

function completeChat(
  provider: LlmProvider,
  observer: InferenceObserver = new RecordingObserver(),
  stagesBeforeRouter: readonly InferenceStage[] = [],
  prices: PriceCatalog = NO_PRICES,
): CompleteChatUseCase {
  const clock = new FixedClock(NOW);
  return new CompleteChatUseCase(
    new InferenceRunner(
      new InferencePipeline([
        ...stagesBeforeRouter,
        new RouterStage(aliasCatalog),
        new CostStage(prices, observer),
        new ProviderStage(registryWithFirstTargetProvider(provider)),
      ]),
      clock,
      new SteppingMonotonicClock(),
      observer,
    ),
    clock,
    fixedRandom,
  );
}

describe('CompleteChatUseCase', () => {
  it("assembles the completion with a predictable id, created, the target's model, the serving provider and summed usage", async () => {
    const provider = new FakeProvider(() => Promise.resolve(PROVIDER_ANSWER));

    const completion = await completeChat(provider).execute(INPUT);

    expect(completion).toEqual({
      id: 'chatcmpl-0123456789ABCDEFGHIJKLMN',
      created: NOW_UNIX_SECONDS,
      model: 'gpt-4o',
      provider: 'openai',
      message: { role: 'assistant', content: 'Hello!' },
      finishReason: 'length',
      usage: { promptTokens: 12, completionTokens: 5, totalTokens: 17 },
    });
  });

  it("reports one completed inference with the requested alias, the target's provider and model, tokens, provider id and monotonic duration", async () => {
    const provider = new FakeProvider(() => Promise.resolve(PROVIDER_ANSWER));
    const observer = new RecordingObserver();

    await completeChat(provider, observer).execute(INPUT);

    expect(observer.completions).toEqual([
      {
        stream: false,
        operation: 'chat',
        alias: 'inteligente',
        provider: 'openai',
        model: 'gpt-4o',
        durationMs: 250.5,
        promptTokens: 12,
        completionTokens: 5,
        providerRequestId: 'provider-req-1',
      },
    ]);
  });

  it.each<[string, PriceCatalog, bigint | undefined]>([
    ['a priced model with its cost', catalogPricingFirstTarget(), 22n],
    ['an unpriced model with an unknown cost', NO_PRICES, undefined],
  ])(
    'hands the completion and the completed inference of %s',
    async (_case, prices, expectedMicroUsd) => {
      const provider = new FakeProvider(() => Promise.resolve(PROVIDER_ANSWER));
      const observer = new RecordingObserver();

      const completion = await completeChat(provider, observer, [], prices).execute(INPUT);

      expect(completion.cost?.microUsd).toBe(expectedMicroUsd);
      expect(observer.completions.map((inference) => inference.cost?.microUsd)).toEqual([
        expectedMicroUsd,
      ]);
      expect(completion).toHaveProperty('cost');
      expect(observer.completions[0]).toHaveProperty('cost');
    },
  );

  it.each<
    [
      string,
      ProviderError,
      Pick<FailedProviderCall, 'failureKind' | 'providerStatus' | 'providerErrorCode'>,
    ]
  >([
    [
      'an error status with its error code',
      new ProviderStatusError(503, 'server_overloaded'),
      { failureKind: 'http_status', providerStatus: 503, providerErrorCode: 'server_overloaded' },
    ],
    [
      'an error status without an error code',
      new ProviderStatusError(500, undefined),
      { failureKind: 'http_status', providerStatus: 500, providerErrorCode: undefined },
    ],
    [
      'a timeout',
      new ProviderTimeoutError(),
      { failureKind: 'timeout', providerStatus: undefined, providerErrorCode: undefined },
    ],
    [
      'an invalid response',
      new ProviderInvalidResponseError(),
      { failureKind: 'invalid_response', providerStatus: undefined, providerErrorCode: undefined },
    ],
    [
      'a network failure',
      new ProviderNetworkError(),
      { failureKind: 'network', providerStatus: undefined, providerErrorCode: undefined },
    ],
  ])(
    'reports a provider failure on %s and propagates the domain error untranslated',
    async (_case, upstreamFailure, classification) => {
      const provider = new FakeProvider(() => Promise.reject(upstreamFailure));
      const observer = new RecordingObserver();

      await expect(completeChat(provider, observer).execute(INPUT)).rejects.toBe(upstreamFailure);

      expect(observer.providerFailures).toEqual([
        { alias: 'inteligente', durationMs: 250.5, ...classification },
      ]);
      expect(observer.completions).toEqual([]);
    },
  );

  it.each<[string, Error]>([
    ['the abort', new DOMException('This operation was aborted', 'AbortError')],
    ['a provider failure', new ProviderNetworkError()],
  ])(
    'reports a cancellation, not a provider failure, when the caller aborts during the call and the provider rejects with %s',
    async (_case, rejection) => {
      const caller = new AbortController();
      const provider = new FakeProvider(() => {
        caller.abort();
        return Promise.reject(rejection);
      });
      const observer = new RecordingObserver();

      await expect(
        completeChat(provider, observer).execute({ ...INPUT, signal: caller.signal }),
      ).rejects.toBeInstanceOf(InferenceCancelledError);

      expect(observer.cancellations).toEqual([
        { operation: 'chat', alias: 'inteligente', durationMs: 250.5 },
      ]);
      expect(observer.providerFailures).toEqual([]);
      expect(observer.completions).toEqual([]);
    },
  );

  it('hands the stages the input stamped with the acceptance instant read from the clock', async () => {
    const provider = new FakeProvider(() => Promise.resolve(PROVIDER_ANSWER));
    const seen: InferenceContext[] = [];

    await completeChat(provider, new RecordingObserver(), [contextRecorder(seen)]).execute(INPUT);

    expect(seen).toEqual([
      {
        ...INPUT,
        request: { ...REQUEST, operation: 'chat' },
        acceptedAt: new Date('2026-12-02T10:00:00.999Z'),
      },
    ]);
  });

  it("hands the first target's provider the request with the target's model, the tenant, the request id and the abort signal", async () => {
    const provider = new FakeProvider(() => Promise.resolve(PROVIDER_ANSWER));

    await completeChat(provider).execute(INPUT);

    expect(provider.received).toHaveLength(1);
    const [call] = provider.received;
    expect(call?.request).toEqual({ ...REQUEST, operation: 'chat', model: 'gpt-4o' });
    expect(call?.context.tenantId).toBe('0199a000-0000-7000-8000-000000000002');
    expect(call?.context.requestId).toBe('0199a000-0000-7000-8000-0000000000aa');
    expect(call?.context.signal).toBe(INPUT.signal);
  });
});
