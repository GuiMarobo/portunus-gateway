import { describe, expect, it } from 'vitest';
import type { AliasCatalog } from '../../routing/domain/alias-catalog';
import { AliasNotFoundError } from '../../routing/domain/alias-not-found.error';
import type { AliasTarget } from '../../routing/domain/model-alias';
import type { InferenceAnswer } from '../domain/inference-answer';
import type { InferenceContext } from '../domain/inference-context';
import type { NextStage } from '../domain/inference-stage';
import { RouterStage } from './router.stage';

const CONTEXT: InferenceContext = {
  tenant: {
    tenantId: '0199a000-0000-7000-8000-000000000002',
    apiKeyId: '0199a000-0000-7000-8000-000000000001',
    keyPrefix: 'ptn_01234567',
  },
  requestId: 'req-1',
  request: { operation: 'chat', model: 'rapido', messages: [{ role: 'user', content: 'Hi' }] },
  signal: new AbortController().signal,
  acceptedAt: new Date('2026-12-02T10:00:00.000Z'),
};

const ANSWER: InferenceAnswer = {
  operation: 'chat',
  target: { provider: 'mock', model: 'mock-small' },
  completion: {
    content: 'Hello from the provider',
    finishReason: 'stop',
    model: 'mock-small',
    usage: { promptTokens: 12, completionTokens: 5 },
    providerRequestId: 'provider-req-1',
  },
};

class FakeAliasCatalog implements AliasCatalog {
  constructor(private readonly aliases: ReadonlyMap<string, readonly AliasTarget[]>) {}

  targetsOf(aliasName: string): Promise<readonly AliasTarget[] | undefined> {
    return Promise.resolve(this.aliases.get(aliasName));
  }
}

const CATALOG = new FakeAliasCatalog(
  new Map([
    [
      'rapido',
      [
        { provider: 'mock', model: 'mock-small' },
        { provider: 'openai', model: 'gpt-4o-mini' },
      ],
    ],
  ]),
);

function recordingNext(received: InferenceContext[]): NextStage {
  return (context) => {
    received.push(context);
    return Promise.resolve(ANSWER);
  };
}

describe('RouterStage', () => {
  it('hands the next stage a new context routed to the first target of the alias, leaving the received one intact', async () => {
    const received: InferenceContext[] = [];

    const answer = await new RouterStage(CATALOG).handle(CONTEXT, recordingNext(received));

    expect(received).toEqual([{ ...CONTEXT, target: { provider: 'mock', model: 'mock-small' } }]);
    expect(CONTEXT).not.toHaveProperty('target');
    expect(answer).toBe(ANSWER);
  });

  it('refuses a model that is not a registered alias without calling the next stage', async () => {
    const received: InferenceContext[] = [];
    const unknownModel = { ...CONTEXT, request: { ...CONTEXT.request, model: 'gpt-4o' } };

    await expect(
      new RouterStage(CATALOG).handle(unknownModel, recordingNext(received)),
    ).rejects.toThrow(AliasNotFoundError);
    expect(received).toEqual([]);
  });
});
