import type { Clock } from '../../../shared/domain/clock';
import type { RandomSource } from '../../../shared/domain/random-source';
import type { ChatCompletion } from '../domain/chat-completion';
import { generateCompletionId } from '../domain/completion-id';
import type { InferenceContext } from '../domain/inference-context';
import type { InferencePipeline } from './inference-pipeline';

const MILLISECONDS_PER_SECOND = 1000;

export class CompleteChatUseCase {
  constructor(
    private readonly pipeline: InferencePipeline,
    private readonly clock: Clock,
    private readonly random: RandomSource,
  ) {}

  async execute(context: InferenceContext): Promise<ChatCompletion> {
    const answer = await this.pipeline.run(context);
    const { promptTokens, completionTokens } = answer.usage;
    return {
      id: generateCompletionId(this.random),
      created: unixSeconds(this.clock.now()),
      model: context.request.model,
      message: { role: 'assistant', content: answer.content },
      finishReason: answer.finishReason,
      usage: { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens },
    };
  }
}

function unixSeconds(instant: Date): number {
  return Math.floor(instant.getTime() / MILLISECONDS_PER_SECOND);
}
