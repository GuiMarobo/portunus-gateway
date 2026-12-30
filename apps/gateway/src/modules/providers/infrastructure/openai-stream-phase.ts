import type { ProviderStreamEvent } from '../domain/llm-provider';
import { ProviderInvalidResponseError } from '../domain/provider-invalid-response.error';

export type OpenAiStreamPhase = 'generating' | 'finished' | 'done';

export type OpenAiStreamStep = ProviderStreamEvent['kind'] | 'done' | 'body-end';

const VALID_TRANSITIONS: Readonly<
  Record<OpenAiStreamPhase, Partial<Record<OpenAiStreamStep, OpenAiStreamPhase>>>
> = {
  generating: { 'content-delta': 'generating', finish: 'finished' },
  finished: { usage: 'finished', done: 'done' },
  done: { 'body-end': 'done' },
};

export function phaseAfter(phase: OpenAiStreamPhase, step: OpenAiStreamStep): OpenAiStreamPhase {
  const nextPhase = VALID_TRANSITIONS[phase][step];
  if (nextPhase === undefined) {
    throw new ProviderInvalidResponseError();
  }
  return nextPhase;
}
