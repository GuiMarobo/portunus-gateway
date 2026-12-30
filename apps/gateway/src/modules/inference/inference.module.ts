import { type DynamicModule, Module } from '@nestjs/common';
import { CLOCK, type Clock } from '../../shared/domain/clock';
import { MONOTONIC_CLOCK, type MonotonicClock } from '../../shared/domain/monotonic-clock';
import { RANDOM_SOURCE, type RandomSource } from '../../shared/domain/random-source';
import { CryptoRandomSource } from '../../shared/infrastructure/crypto-random-source';
import { PerformanceMonotonicClock } from '../../shared/infrastructure/performance-monotonic-clock';
import { PRICE_CATALOG, type PriceCatalog } from '../pricing/domain/price-catalog';
import { PriceCatalogModule } from '../pricing/price-catalog.module';
import { PROVIDER_REGISTRY, type ProviderRegistry } from '../providers/domain/provider-registry';
import { ProvidersModule } from '../providers/providers.module';
import { ALIAS_CATALOG, type AliasCatalog } from '../routing/domain/alias-catalog';
import { RoutingModule } from '../routing/routing.module';
import { CompleteChatUseCase } from './application/complete-chat.use-case';
import { CostStage } from './application/cost.stage';
import { CreateEmbeddingsUseCase } from './application/create-embeddings.use-case';
import { InferencePipeline } from './application/inference-pipeline';
import { InferenceRunner } from './application/inference-runner';
import { ProviderStage } from './application/provider.stage';
import { RouterStage } from './application/router.stage';
import { StreamChatUseCase } from './application/stream-chat.use-case';
import { INFERENCE_OBSERVER, type InferenceObserver } from './domain/inference-observer';
import type { InferenceStage } from './domain/inference-stage';
import { LoggedInferenceObserver } from './infrastructure/logged-inference-observer';
import { ChatCompletionsController } from './presentation/chat-completions.controller';
import { EmbeddingsController } from './presentation/embeddings.controller';

const INFERENCE_STAGES = Symbol('InferenceStages');

@Module({})
export class InferenceModule {
  static register(clock: Clock): DynamicModule {
    return {
      module: InferenceModule,
      imports: [ProvidersModule, RoutingModule, PriceCatalogModule],
      controllers: [ChatCompletionsController, EmbeddingsController],
      providers: [
        { provide: CLOCK, useValue: clock },
        { provide: MONOTONIC_CLOCK, useClass: PerformanceMonotonicClock },
        { provide: RANDOM_SOURCE, useClass: CryptoRandomSource },
        { provide: INFERENCE_OBSERVER, useClass: LoggedInferenceObserver },
        {
          provide: INFERENCE_STAGES,
          useFactory: (
            aliases: AliasCatalog,
            prices: PriceCatalog,
            observer: InferenceObserver,
            providers: ProviderRegistry,
          ): readonly InferenceStage[] => [
            new RouterStage(aliases),
            new CostStage(prices, observer),
            new ProviderStage(providers),
          ],
          inject: [ALIAS_CATALOG, PRICE_CATALOG, INFERENCE_OBSERVER, PROVIDER_REGISTRY],
        },
        {
          provide: InferencePipeline,
          useFactory: (stages: readonly InferenceStage[]) => new InferencePipeline(stages),
          inject: [INFERENCE_STAGES],
        },
        {
          provide: InferenceRunner,
          useFactory: (
            pipeline: InferencePipeline,
            clock: Clock,
            monotonicClock: MonotonicClock,
            observer: InferenceObserver,
          ) => new InferenceRunner(pipeline, clock, monotonicClock, observer),
          inject: [InferencePipeline, CLOCK, MONOTONIC_CLOCK, INFERENCE_OBSERVER],
        },
        {
          provide: CompleteChatUseCase,
          useFactory: (runner: InferenceRunner, clock: Clock, random: RandomSource) =>
            new CompleteChatUseCase(runner, clock, random),
          inject: [InferenceRunner, CLOCK, RANDOM_SOURCE],
        },
        {
          provide: StreamChatUseCase,
          useFactory: (runner: InferenceRunner, clock: Clock, random: RandomSource) =>
            new StreamChatUseCase(runner, clock, random),
          inject: [InferenceRunner, CLOCK, RANDOM_SOURCE],
        },
        {
          provide: CreateEmbeddingsUseCase,
          useFactory: (runner: InferenceRunner) => new CreateEmbeddingsUseCase(runner),
          inject: [InferenceRunner],
        },
      ],
      exports: [CompleteChatUseCase],
    };
  }
}
