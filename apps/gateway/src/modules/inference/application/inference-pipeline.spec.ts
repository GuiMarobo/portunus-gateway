import { describe, expect, it } from 'vitest';
import { ProviderTimeoutError } from '../../providers/domain/provider-timeout.error';
import { Money } from '../../pricing/domain/money';
import type { LlmProvider } from '../../providers/domain/llm-provider';
import type { ProviderRegistry } from '../../providers/domain/provider-registry';
import type { ChatAnswer, InferenceAnswer } from '../domain/inference-answer';
import type { InferenceContext } from '../domain/inference-context';
import type { InferenceStage, NextStage } from '../domain/inference-stage';
import { InferencePipeline } from './inference-pipeline';
import { PipelineAssemblyError } from './pipeline-assembly.error';
import { ProviderStage } from './provider.stage';

const CONTEXT: InferenceContext = {
  tenant: {
    tenantId: '0199a000-0000-7000-8000-000000000002',
    apiKeyId: '0199a000-0000-7000-8000-000000000001',
    keyPrefix: 'ptn_01234567',
  },
  requestId: 'req-1',
  request: { operation: 'chat', model: 'gpt-4o', messages: [{ role: 'user', content: 'Hi' }] },
  signal: new AbortController().signal,
  acceptedAt: new Date('2026-12-02T10:00:00.000Z'),
};

const PROVIDER_ANSWER: ChatAnswer = {
  operation: 'chat',
  target: { provider: 'mock', model: 'gpt-4o' },
  completion: {
    content: 'Hello from the provider',
    finishReason: 'stop',
    model: 'gpt-4o',
    usage: { promptTokens: 12, completionTokens: 5 },
    providerRequestId: 'provider-req-1',
  },
};

function stage(
  name: string,
  handle: (context: InferenceContext, next: NextStage) => Promise<InferenceAnswer>,
): InferenceStage {
  return { name, handle };
}

function answering(name: string, answer: InferenceAnswer): InferenceStage {
  return stage(name, () => Promise.resolve(answer));
}

function recordingPassThrough(name: string, visited: string[]): InferenceStage {
  return stage(name, (context, next) => {
    visited.push(name);
    return next(context);
  });
}

describe('InferencePipeline', () => {
  it('runs the stages in the declared order and returns the last answer', async () => {
    const visited: string[] = [];
    const pipeline = new InferencePipeline([
      recordingPassThrough('first', visited),
      recordingPassThrough('second', visited),
      stage('provider', () => {
        visited.push('provider');
        return Promise.resolve(PROVIDER_ANSWER);
      }),
    ]);

    const answer = await pipeline.run(CONTEXT);

    expect(visited).toEqual(['first', 'second', 'provider']);
    expect(answer).toEqual(PROVIDER_ANSWER);
  });

  it('stops at a stage that answers without calling next', async () => {
    const visited: string[] = [];
    const cachedAnswer = {
      ...PROVIDER_ANSWER,
      completion: { ...PROVIDER_ANSWER.completion, content: 'Hello from the cache' },
    };
    const pipeline = new InferencePipeline([
      recordingPassThrough('first', visited),
      answering('cache', cachedAnswer),
      recordingPassThrough('provider', visited),
    ]);

    const answer = await pipeline.run(CONTEXT);

    expect(answer).toEqual(cachedAnswer);
    expect(visited).toEqual(['first']);
  });

  it('lets a stage act on the inner answer on the way back', async () => {
    const pipeline = new InferencePipeline([
      stage('cost', async (context, next) => {
        const answer = await next(context);
        return { ...answer, cost: Money.ofMicroUsd(22n) };
      }),
      answering('provider', PROVIDER_ANSWER),
    ]);

    const answer = await pipeline.run(CONTEXT);

    expect(answer).toEqual({ ...PROVIDER_ANSWER, cost: Money.ofMicroUsd(22n) });
  });

  it('hands the next stage the new context a stage passes to next, leaving the received one intact', async () => {
    const received: InferenceContext[] = [];
    const pipeline = new InferencePipeline([
      stage('router', (context, next) => {
        received.push(context);
        return next({ ...context, requestId: 'req-rewritten' });
      }),
      stage('provider', (context) => {
        received.push(context);
        return Promise.resolve(PROVIDER_ANSWER);
      }),
    ]);

    await pipeline.run(CONTEXT);

    expect(received.map((context) => context.requestId)).toEqual(['req-1', 'req-rewritten']);
    expect(received[0]).toBe(CONTEXT);
    expect(CONTEXT.requestId).toBe('req-1');
  });

  it('lets an error thrown by an inner stage rise through the outer stages', async () => {
    const visited: string[] = [];
    const timeout = new ProviderTimeoutError();
    const pipeline = new InferencePipeline([
      recordingPassThrough('first', visited),
      stage('provider', () => Promise.reject(timeout)),
    ]);

    await expect(pipeline.run(CONTEXT)).rejects.toBe(timeout);
    expect(visited).toEqual(['first']);
  });

  it('refuses to assemble an empty chain instead of answering with nothing', () => {
    expect(() => new InferencePipeline([])).toThrow(PipelineAssemblyError);
  });

  it('fails as misassembled when the last stage calls next', async () => {
    const pipeline = new InferencePipeline([recordingPassThrough('first', [])]);

    await expect(pipeline.run(CONTEXT)).rejects.toThrow(PipelineAssemblyError);
  });

  it('fails as misassembled when the provider stage runs without a router choosing a target', async () => {
    const answeringProvider: LlmProvider = {
      chat: () => Promise.resolve(PROVIDER_ANSWER.completion),
      chatStream: () => Promise.reject(new Error('not called')),
      embed: () => Promise.reject(new Error('not called')),
    };
    const everyProviderConfigured: ProviderRegistry = {
      isConfigured: () => true,
      get: () => answeringProvider,
    };
    const pipeline = new InferencePipeline([new ProviderStage(everyProviderConfigured)]);

    await expect(pipeline.run(CONTEXT)).rejects.toThrow(PipelineAssemblyError);
  });
});
