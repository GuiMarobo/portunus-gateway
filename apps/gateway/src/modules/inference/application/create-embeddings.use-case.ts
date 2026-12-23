import type { EmbeddingList } from '../domain/embedding-list';
import type { EmbeddingsRequest } from '../domain/embeddings-request';
import type { InferenceInput } from '../domain/inference-context';
import type { InferenceRunner } from './inference-runner';
import { PipelineAssemblyError } from './pipeline-assembly.error';

export class CreateEmbeddingsUseCase {
  constructor(private readonly runner: InferenceRunner) {}

  async execute(input: InferenceInput<EmbeddingsRequest>): Promise<EmbeddingList> {
    const answer = await this.runner.run({
      ...input,
      request: { ...input.request, operation: 'embeddings' },
    });
    if (answer.operation !== 'embeddings') {
      throw new PipelineAssemblyError(
        'the pipeline answered an embeddings request with another operation',
      );
    }
    const { target, embeddings, cost } = answer;
    const { promptTokens } = embeddings.usage;
    return {
      model: target.model,
      provider: target.provider,
      vectors: embeddings.vectors,
      usage: { promptTokens, totalTokens: promptTokens },
      cost,
    };
  }
}
