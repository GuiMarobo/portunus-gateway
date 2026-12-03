import { describe, expect, it } from 'vitest';
import type {
  LlmProvider,
  ProviderCallContext,
  ProviderCompletion,
} from '../../providers/domain/llm-provider';
import { ProviderStatusError } from '../../providers/domain/provider-status.error';
import type { ChatRequest } from '../domain/chat-request';
import type { InferenceContext } from '../domain/inference-context';
import { FixedClock } from '../../../testing/fixed-clock';
import { CompleteChatUseCase } from './complete-chat.use-case';
import { InferencePipeline } from './inference-pipeline';
import { ProviderStage } from './provider.stage';

const NOW = new Date('2026-12-02T10:00:00.999Z');
const NOW_UNIX_SECONDS = 1796205600;
const ASCENDING_BYTES = Uint8Array.from({ length: 24 }, (_, index) => index);
const fixedRandom = { bytes: (size: number) => ASCENDING_BYTES.subarray(0, size) };

const REQUEST: ChatRequest = {
  model: 'gpt-4o',
  messages: [{ role: 'user', content: 'Say hello' }],
  temperature: 0.2,
};

const CONTEXT: InferenceContext = {
  tenant: {
    tenantId: '0199a000-0000-7000-8000-000000000002',
    apiKeyId: '0199a000-0000-7000-8000-000000000001',
    keyPrefix: 'ptn_01234567',
  },
  requestId: '0199a000-0000-7000-8000-0000000000aa',
  request: REQUEST,
  signal: new AbortController().signal,
};

const PROVIDER_ANSWER: ProviderCompletion = {
  content: 'Hello!',
  finishReason: 'length',
  model: 'gpt-4o-2024-08-06',
  usage: { promptTokens: 12, completionTokens: 5 },
  providerRequestId: 'provider-req-1',
};

interface ReceivedCall {
  readonly request: ChatRequest;
  readonly context: ProviderCallContext;
}

class FakeProvider implements LlmProvider {
  readonly received: ReceivedCall[] = [];

  constructor(private readonly outcome: () => Promise<ProviderCompletion>) {}

  chat(request: ChatRequest, context: ProviderCallContext): Promise<ProviderCompletion> {
    this.received.push({ request, context });
    return this.outcome();
  }
}

function completeChat(provider: LlmProvider): CompleteChatUseCase {
  return new CompleteChatUseCase(
    new InferencePipeline([new ProviderStage(provider)]),
    new FixedClock(NOW),
    fixedRandom,
  );
}

describe('CompleteChatUseCase', () => {
  it('assembles the completion with a predictable id, created, the echoed model and summed usage', async () => {
    const provider = new FakeProvider(() => Promise.resolve(PROVIDER_ANSWER));

    const completion = await completeChat(provider).execute(CONTEXT);

    expect(completion).toEqual({
      id: 'chatcmpl-0123456789ABCDEFGHIJKLMN',
      created: NOW_UNIX_SECONDS,
      model: 'gpt-4o',
      message: { role: 'assistant', content: 'Hello!' },
      finishReason: 'length',
      usage: { promptTokens: 12, completionTokens: 5, totalTokens: 17 },
    });
  });

  it('propagates the provider domain error as is, with no HTTP translation', async () => {
    const upstreamFailure = new ProviderStatusError(503, 'server_overloaded');
    const provider = new FakeProvider(() => Promise.reject(upstreamFailure));

    await expect(completeChat(provider).execute(CONTEXT)).rejects.toBe(upstreamFailure);
  });

  it('hands the provider the request with the tenant, the request id and the abort signal', async () => {
    const provider = new FakeProvider(() => Promise.resolve(PROVIDER_ANSWER));

    await completeChat(provider).execute(CONTEXT);

    expect(provider.received).toHaveLength(1);
    const [call] = provider.received;
    expect(call?.request).toEqual(REQUEST);
    expect(call?.context.tenantId).toBe('0199a000-0000-7000-8000-000000000002');
    expect(call?.context.requestId).toBe('0199a000-0000-7000-8000-0000000000aa');
    expect(call?.context.signal).toBe(CONTEXT.signal);
  });
});
