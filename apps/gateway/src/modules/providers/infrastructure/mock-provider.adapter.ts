import type { ChatRequest } from '../../inference/domain/chat-request';
import type { LlmProvider, ProviderCallContext, ProviderCompletion } from '../domain/llm-provider';
import { toOpenAiChatRequest } from './openai-chat-request';
import {
  completionFromOutcome,
  FIRST_ERROR_STATUS,
  type ProviderCallOutcome,
} from './provider-call-outcome';

const CHAT_COMPLETIONS_PATH = '/chat/completions';
const REQUEST_ID_HEADER = 'x-request-id';
const JSON_MEDIA_TYPE = 'application/json';
const MAX_ERROR_BODY_BYTES = 64 * 1024;

export interface MockProviderOptions {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly timeoutMs: number;
}

export class MockProviderAdapter implements LlmProvider {
  private readonly chatCompletionsUrl: string;

  constructor(private readonly options: MockProviderOptions) {
    this.chatCompletionsUrl = options.baseUrl + CHAT_COMPLETIONS_PATH;
  }

  async chat(request: ChatRequest, context: ProviderCallContext): Promise<ProviderCompletion> {
    return completionFromOutcome(await this.call(request, context));
  }

  private async call(
    request: ChatRequest,
    context: ProviderCallContext,
  ): Promise<ProviderCallOutcome> {
    const timeout = AbortSignal.timeout(this.options.timeoutMs);
    try {
      const response = await fetch(this.chatCompletionsUrl, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.options.apiKey}`,
          'content-type': JSON_MEDIA_TYPE,
          accept: JSON_MEDIA_TYPE,
          [REQUEST_ID_HEADER]: context.requestId,
        },
        body: JSON.stringify(toOpenAiChatRequest(request)),
        redirect: 'manual',
        signal: AbortSignal.any([context.signal, timeout]),
      });
      return {
        kind: 'response',
        status: response.status,
        body: await bodyOf(response),
        providerRequestId: response.headers.get(REQUEST_ID_HEADER) ?? undefined,
      };
    } catch (error) {
      context.signal.throwIfAborted();
      if (timeout.aborted) {
        return { kind: 'timeout' };
      }
      if (error instanceof TypeError) {
        return { kind: 'network-failure' };
      }
      throw error;
    }
  }
}

function bodyOf(response: Response): Promise<string> {
  return response.status >= FIRST_ERROR_STATUS
    ? textUpTo(response, MAX_ERROR_BODY_BYTES)
    : response.text();
}

async function textUpTo(response: Response, maxBytes: number): Promise<string> {
  if (response.body === null) {
    return '';
  }
  const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;
  while (receivedBytes < maxBytes) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    chunks.push(value);
    receivedBytes += value.byteLength;
  }
  await reader.cancel();
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, maxBytes));
}
