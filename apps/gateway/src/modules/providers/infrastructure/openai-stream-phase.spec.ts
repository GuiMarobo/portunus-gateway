import { describe, expect, it } from 'vitest';
import { ProviderInvalidResponseError } from '../domain/provider-invalid-response.error';
import { type OpenAiStreamPhase, type OpenAiStreamStep, phaseAfter } from './openai-stream-phase';

function phaseAfterAll(steps: readonly OpenAiStreamStep[]): OpenAiStreamPhase {
  return steps.reduce(phaseAfter, 'generating');
}

describe('phaseAfter', () => {
  it.each<[string, readonly OpenAiStreamStep[], OpenAiStreamPhase]>([
    ['content still arriving', ['content-delta', 'content-delta'], 'generating'],
    ['[DONE] after the finish reason', ['content-delta', 'finish', 'done'], 'done'],
    ['[DONE] after usage', ['content-delta', 'finish', 'usage', 'done'], 'done'],
    ['the body ending after [DONE]', ['finish', 'done', 'body-end'], 'done'],
  ])('accepts %s', (_case, steps, expected) => {
    expect(phaseAfterAll(steps)).toBe(expected);
  });

  it.each<[string, readonly OpenAiStreamStep[], OpenAiStreamStep]>([
    ['content after the finish reason', ['content-delta', 'finish'], 'content-delta'],
    ['[DONE] before the finish reason', ['content-delta'], 'done'],
    ['usage before the finish reason', ['content-delta'], 'usage'],
    ['the body ending before the finish reason', ['content-delta'], 'body-end'],
    ['the body ending without [DONE]', ['content-delta', 'finish', 'usage'], 'body-end'],
  ])('refuses %s as an invalid response', (_case, validSteps, invalidStep) => {
    const phase = phaseAfterAll(validSteps);

    expect(() => phaseAfter(phase, invalidStep)).toThrow(ProviderInvalidResponseError);
  });
});
