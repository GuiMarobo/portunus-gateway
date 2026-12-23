import type { AliasCatalog } from '../../routing/domain/alias-catalog';
import { AliasNotFoundError } from '../../routing/domain/alias-not-found.error';
import { type AliasTarget, isAliasName } from '../../routing/domain/model-alias';
import type { InferenceAnswer } from '../domain/inference-answer';
import type { InferenceContext } from '../domain/inference-context';
import type { InferenceStage, NextStage } from '../domain/inference-stage';

export class RouterStage implements InferenceStage {
  readonly name = 'router';

  constructor(private readonly aliases: AliasCatalog) {}

  async handle(context: InferenceContext, next: NextStage): Promise<InferenceAnswer> {
    const target = await this.firstTargetOf(context.request.model);
    if (target === undefined) {
      throw new AliasNotFoundError();
    }
    return next({ ...context, target });
  }

  private async firstTargetOf(model: string): Promise<AliasTarget | undefined> {
    if (!isAliasName(model)) {
      return undefined;
    }
    const [target] = (await this.aliases.targetsOf(model)) ?? [];
    return target;
  }
}
