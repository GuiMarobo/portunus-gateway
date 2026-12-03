import { type DynamicModule, Module } from '@nestjs/common';
import { CLOCK, type Clock } from '../../shared/domain/clock';
import { MONOTONIC_CLOCK, type MonotonicClock } from '../../shared/domain/monotonic-clock';
import { RANDOM_SOURCE, type RandomSource } from '../../shared/domain/random-source';
import { CryptoRandomSource } from '../../shared/infrastructure/crypto-random-source';
import { PerformanceMonotonicClock } from '../../shared/infrastructure/performance-monotonic-clock';
import { LLM_PROVIDER, type LlmProvider } from '../providers/domain/llm-provider';
import { ProvidersModule } from '../providers/providers.module';
import { CompleteChatUseCase } from './application/complete-chat.use-case';
import { InferencePipeline } from './application/inference-pipeline';
import { ProviderStage } from './application/provider.stage';
import { INFERENCE_OBSERVER, type InferenceObserver } from './domain/inference-observer';
import type { InferenceStage } from './domain/inference-stage';
import { LoggedInferenceObserver } from './infrastructure/logged-inference-observer';
import { ChatCompletionsController } from './presentation/chat-completions.controller';

const INFERENCE_STAGES = Symbol('InferenceStages');

@Module({})
export class InferenceModule {
  static register(clock: Clock): DynamicModule {
    return {
      module: InferenceModule,
      imports: [ProvidersModule],
      controllers: [ChatCompletionsController],
      providers: [
        { provide: CLOCK, useValue: clock },
        { provide: MONOTONIC_CLOCK, useClass: PerformanceMonotonicClock },
        { provide: RANDOM_SOURCE, useClass: CryptoRandomSource },
        { provide: INFERENCE_OBSERVER, useClass: LoggedInferenceObserver },
        {
          provide: INFERENCE_STAGES,
          useFactory: (provider: LlmProvider): readonly InferenceStage[] => [
            new ProviderStage(provider),
          ],
          inject: [LLM_PROVIDER],
        },
        {
          provide: InferencePipeline,
          useFactory: (stages: readonly InferenceStage[]) => new InferencePipeline(stages),
          inject: [INFERENCE_STAGES],
        },
        {
          provide: CompleteChatUseCase,
          useFactory: (
            pipeline: InferencePipeline,
            clock: Clock,
            monotonicClock: MonotonicClock,
            random: RandomSource,
            observer: InferenceObserver,
          ) => new CompleteChatUseCase(pipeline, clock, monotonicClock, random, observer),
          inject: [InferencePipeline, CLOCK, MONOTONIC_CLOCK, RANDOM_SOURCE, INFERENCE_OBSERVER],
        },
      ],
      exports: [CompleteChatUseCase],
    };
  }
}
