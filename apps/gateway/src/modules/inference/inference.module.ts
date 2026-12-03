import { type DynamicModule, Module } from '@nestjs/common';
import { CLOCK, type Clock } from '../../shared/domain/clock';
import { RANDOM_SOURCE, type RandomSource } from '../../shared/domain/random-source';
import { CryptoRandomSource } from '../../shared/infrastructure/crypto-random-source';
import { LLM_PROVIDER, type LlmProvider } from '../providers/domain/llm-provider';
import { ProvidersModule } from '../providers/providers.module';
import { CompleteChatUseCase } from './application/complete-chat.use-case';
import { InferencePipeline } from './application/inference-pipeline';
import { ProviderStage } from './application/provider.stage';
import type { InferenceStage } from './domain/inference-stage';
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
        { provide: RANDOM_SOURCE, useClass: CryptoRandomSource },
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
          useFactory: (pipeline: InferencePipeline, clock: Clock, random: RandomSource) =>
            new CompleteChatUseCase(pipeline, clock, random),
          inject: [InferencePipeline, CLOCK, RANDOM_SOURCE],
        },
      ],
      exports: [CompleteChatUseCase],
    };
  }
}
