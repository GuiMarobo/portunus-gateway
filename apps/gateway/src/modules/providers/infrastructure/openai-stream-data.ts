import { z } from 'zod';
import type { ProviderStreamEvent } from '../domain/llm-provider';
import { ProviderInvalidResponseError } from '../domain/provider-invalid-response.error';
import {
  finishReasonSchema,
  parseJson,
  tokenUsageFrom,
  tokenUsageSchema,
} from './provider-call-outcome';

const DONE_DATA = '[DONE]';

const choiceSchema = z.looseObject({
  index: z.literal(0),
  delta: z.looseObject({
    content: z.string().nullish(),
    refusal: z.literal('').nullish(),
    tool_calls: z.array(z.unknown()).max(0).nullish(),
  }),
  finish_reason: finishReasonSchema.nullish(),
});

const chunkSchema = z
  .looseObject({
    model: z.string(),
    choices: z.array(choiceSchema).max(1),
    usage: tokenUsageSchema.nullish(),
  })
  .refine(({ choices, usage }) => !usage || choices.length === 0);

type Chunk = z.infer<typeof chunkSchema>;

export type OpenAiStreamData =
  | {
      readonly kind: 'chunk';
      readonly model: string;
      readonly events: readonly ProviderStreamEvent[];
    }
  | { readonly kind: 'done' };

export function openAiStreamDataFrom(data: string): OpenAiStreamData {
  if (data === DONE_DATA) {
    return { kind: 'done' };
  }
  const parsed = chunkSchema.safeParse(parseJson(data));
  if (!parsed.success) {
    throw new ProviderInvalidResponseError();
  }
  return { kind: 'chunk', model: parsed.data.model, events: [...eventsOf(parsed.data)] };
}

function* eventsOf({ choices, usage }: Chunk): Generator<ProviderStreamEvent, void, undefined> {
  for (const { delta, finish_reason: finishReason } of choices) {
    if (typeof delta.content === 'string') {
      yield { kind: 'content-delta', content: delta.content };
    }
    if (finishReason) {
      yield { kind: 'finish', finishReason };
    }
  }
  if (usage) {
    yield { kind: 'usage', usage: tokenUsageFrom(usage) };
  }
}
