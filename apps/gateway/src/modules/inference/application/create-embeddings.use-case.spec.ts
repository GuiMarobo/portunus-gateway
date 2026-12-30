import { describe, expect, it } from 'vitest';
import type { MonotonicClock } from '../../../shared/domain/monotonic-clock';
import { FixedClock } from '../../../testing/fixed-clock';
import { Money } from '../../pricing/domain/money';
import type { PriceCatalog } from '../../pricing/domain/price-catalog';
import type {
  LlmProvider,
  ProviderChatStream,
  ProviderCompletion,
  ProviderEmbeddings,
} from '../../providers/domain/llm-provider';
import { ProviderStatusError } from '../../providers/domain/provider-status.error';
import type { ProviderRegistry } from '../../providers/domain/provider-registry';
import type { AliasCatalog } from '../../routing/domain/alias-catalog';
import type { EmbeddingsRequest } from '../domain/embeddings-request';
import type { InferenceInput } from '../domain/inference-context';
import type {
  CompletedInference,
  FailedProviderCall,
  InferenceObserver,
} from '../domain/inference-observer';
import { CostStage } from './cost.stage';
import { CreateEmbeddingsUseCase } from './create-embeddings.use-case';
import { InferencePipeline } from './inference-pipeline';
import { InferenceRunner } from './inference-runner';
import { ProviderStage } from './provider.stage';
import { RouterStage } from './router.stage';

const REQUEST: EmbeddingsRequest = {
  model: 'vetores',
  input: ['first text', 'second text'],
  encodingFormat: 'base64',
  dimensions: 3,
};

const INPUT: InferenceInput<EmbeddingsRequest> = {
  tenant: {
    tenantId: '0199a000-0000-7000-8000-000000000002',
    apiKeyId: '0199a000-0000-7000-8000-000000000001',
    keyPrefix: 'ptn_01234567',
  },
  requestId: '0199a000-0000-7000-8000-0000000000bb',
  request: REQUEST,
  signal: new AbortController().signal,
};

const PROVIDER_ANSWER: ProviderEmbeddings = {
  model: 'text-embedding-3-small-2024',
  vectors: ['AAAAAAAAgD8AAABA', 'AABAQAAAgEAAAKBA'],
  usage: { promptTokens: 7 },
  providerRequestId: 'provider-req-9',
};

const TARGET = { provider: 'openai', model: 'text-embedding-3-small' };

class FakeProvider implements LlmProvider {
  readonly received: EmbeddingsRequest[] = [];

  constructor(private readonly outcome: () => Promise<ProviderEmbeddings>) {}

  chat(): Promise<ProviderCompletion> {
    return Promise.reject(new Error('an embeddings request reached the chat method'));
  }

  chatStream(): Promise<ProviderChatStream> {
    return Promise.reject(new Error('an embeddings request reached the stream method'));
  }

  embed(request: EmbeddingsRequest): Promise<ProviderEmbeddings> {
    this.received.push(request);
    return this.outcome();
  }
}

class SteppingMonotonicClock implements MonotonicClock {
  private readonly readings = [1000.25, 1250.75];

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

  completed(inference: CompletedInference): void {
    this.completions.push(inference);
  }

  providerFailed(failure: FailedProviderCall): void {
    this.providerFailures.push(failure);
  }

  streamFailed(): void {
    throw new Error('embeddings do not report stream failures');
  }

  cancelled(): void {
    return;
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

function dollars(amount: string): Money {
  const money = Money.parseDollars(amount);
  if (money === undefined) {
    throw new Error('invalid price in test');
  }
  return money;
}

const PRICES: PriceCatalog = {
  historyOf: (provider, model) =>
    Promise.resolve(
      provider === TARGET.provider && model === TARGET.model
        ? [
            {
              inputPerMillionTokens: dollars('1'),
              outputPerMillionTokens: dollars('2'),
              validFrom: new Date('2026-12-01T00:00:00.000Z'),
            },
          ]
        : [],
    ),
};

const aliasCatalog: AliasCatalog = {
  targetsOf: (aliasName) => Promise.resolve(aliasName === 'vetores' ? [TARGET] : undefined),
};

function registryWith(provider: LlmProvider): ProviderRegistry {
  return {
    isConfigured: (slug) => slug === TARGET.provider,
    get: (slug) => {
      if (slug !== TARGET.provider) {
        throw new Error(`provider ${slug} is not configured in this test`);
      }
      return provider;
    },
  };
}

function createEmbeddings(
  provider: LlmProvider,
  observer: InferenceObserver = new RecordingObserver(),
): CreateEmbeddingsUseCase {
  return new CreateEmbeddingsUseCase(
    new InferenceRunner(
      new InferencePipeline([
        new RouterStage(aliasCatalog),
        new CostStage(PRICES, observer),
        new ProviderStage(registryWith(provider)),
      ]),
      new FixedClock(new Date('2026-12-02T10:00:00.000Z')),
      new SteppingMonotonicClock(),
      observer,
    ),
  );
}

describe('CreateEmbeddingsUseCase', () => {
  it("assembles the list with the target's model, the serving provider, the vectors as they came, usage and a cost at the input price only", async () => {
    const provider = new FakeProvider(() => Promise.resolve(PROVIDER_ANSWER));

    const list = await createEmbeddings(provider).execute(INPUT);

    expect(list).toEqual({
      model: 'text-embedding-3-small',
      provider: 'openai',
      vectors: ['AAAAAAAAgD8AAABA', 'AABAQAAAgEAAAKBA'],
      usage: { promptTokens: 7, totalTokens: 7 },
      cost: Money.ofMicroUsd(7n),
    });
    expect(provider.received).toEqual([
      { ...REQUEST, operation: 'embeddings', model: 'text-embedding-3-small' },
    ]);
  });

  it("reports one completed embeddings inference with the target's provider and model, input tokens only, provider id and cost", async () => {
    const observer = new RecordingObserver();

    await createEmbeddings(
      new FakeProvider(() => Promise.resolve(PROVIDER_ANSWER)),
      observer,
    ).execute(INPUT);

    expect(observer.completions).toEqual([
      {
        stream: false,
        operation: 'embeddings',
        alias: 'vetores',
        provider: 'openai',
        model: 'text-embedding-3-small',
        durationMs: 250.5,
        promptTokens: 7,
        completionTokens: 0,
        providerRequestId: 'provider-req-9',
        cost: Money.ofMicroUsd(7n),
      },
    ]);
  });

  it('reports a provider failure and propagates the domain error untranslated', async () => {
    const upstreamFailure = new ProviderStatusError(500, undefined);
    const observer = new RecordingObserver();

    await expect(
      createEmbeddings(new FakeProvider(() => Promise.reject(upstreamFailure)), observer).execute(
        INPUT,
      ),
    ).rejects.toBe(upstreamFailure);

    expect(observer.providerFailures).toEqual([
      {
        alias: 'vetores',
        durationMs: 250.5,
        failureKind: 'http_status',
        providerStatus: 500,
        providerErrorCode: undefined,
      },
    ]);
    expect(observer.completions).toEqual([]);
  });
});
