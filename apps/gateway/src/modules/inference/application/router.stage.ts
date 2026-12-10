import type { AliasCatalog } from '../../routing/domain/alias-catalog';
import { AliasNotFoundError } from '../../routing/domain/alias-not-found.error';
import type { InferenceAnswer } from '../domain/inference-answer';
import type { InferenceContext } from '../domain/inference-context';
import type { InferenceStage, NextStage } from '../domain/inference-stage';

export class RouterStage implements InferenceStage {
  readonly name = 'router';

  constructor(private readonly aliases: AliasCatalog) {}

  async handle(context: InferenceContext, next: NextStage): Promise<InferenceAnswer> {
    const [target] = (await this.aliases.targetsOf(context.request.model)) ?? [];
    if (target === undefined) {
      throw new AliasNotFoundError();
    }
    return next({ ...context, target });
  }
}
