import type { Clock } from '../../../shared/domain/clock';
import type { RandomSource } from '../../../shared/domain/random-source';
import type { ChatCompletion } from '../domain/chat-completion';
import type { ChatRequest } from '../domain/chat-request';
import { generateCompletionId } from '../domain/completion-id';
import type { InferenceInput } from '../domain/inference-context';
import type { InferenceRunner } from './inference-runner';
import { PipelineAssemblyError } from './pipeline-assembly.error';

const MILLISECONDS_PER_SECOND = 1000;

export class CompleteChatUseCase {
  constructor(
    private readonly runner: InferenceRunner,
    private readonly clock: Clock,
    private readonly random: RandomSource,
  ) {}

  async execute(input: InferenceInput<ChatRequest>): Promise<ChatCompletion> {
    const answer = await this.runner.run({
      ...input,
      request: { ...input.request, operation: 'chat' },
    });
    if (answer.operation !== 'chat') {
      throw new PipelineAssemblyError(
        'the pipeline answered a chat request with another operation',
      );
    }
    const { target, completion, cost } = answer;
    const { promptTokens, completionTokens } = completion.usage;
    return {
      id: generateCompletionId(this.random),
      created: unixSeconds(this.clock.now()),
      model: target.model,
      provider: target.provider,
      message: { role: 'assistant', content: completion.content },
      finishReason: completion.finishReason,
      usage: { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens },
      cost,
    };
  }
}

function unixSeconds(instant: Date): number {
  return Math.floor(instant.getTime() / MILLISECONDS_PER_SECOND);
}
