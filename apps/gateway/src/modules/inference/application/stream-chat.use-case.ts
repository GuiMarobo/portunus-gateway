import type { Clock } from '../../../shared/domain/clock';
import type { RandomSource } from '../../../shared/domain/random-source';
import type { ChatRequest } from '../domain/chat-request';
import type { ChatStream } from '../domain/chat-stream';
import { generateCompletionId } from '../domain/completion-id';
import type { InferenceInput } from '../domain/inference-context';
import { unixSeconds } from '../domain/unix-seconds';
import type { InferenceRunner } from './inference-runner';
import { PipelineAssemblyError } from './pipeline-assembly.error';

export class StreamChatUseCase {
  constructor(
    private readonly runner: InferenceRunner,
    private readonly clock: Clock,
    private readonly random: RandomSource,
  ) {}

  async execute(input: InferenceInput<ChatRequest>): Promise<ChatStream> {
    const providerCall = new AbortController();
    const close = (): void => {
      providerCall.abort();
    };
    try {
      return await this.open(
        { ...input, signal: AbortSignal.any([input.signal, providerCall.signal]) },
        close,
      );
    } catch (error) {
      close();
      throw error;
    }
  }

  private async open(
    input: InferenceInput<ChatRequest>,
    close: ChatStream['close'],
  ): Promise<ChatStream> {
    const answer = await this.runner.run({
      ...input,
      request: { ...input.request, operation: 'chat-stream' },
    });
    if (answer.operation !== 'chat-stream') {
      throw new PipelineAssemblyError(
        'the pipeline answered a streamed chat request with another operation',
      );
    }
    return {
      id: generateCompletionId(this.random),
      created: unixSeconds(this.clock.now()),
      model: answer.target.model,
      provider: answer.target.provider,
      events: answer.events,
      close,
    };
  }
}
