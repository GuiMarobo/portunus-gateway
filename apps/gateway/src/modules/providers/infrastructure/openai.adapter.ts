import type { ChatRequest } from '../../inference/domain/chat-request';
import type {
  EmbeddingEncodingFormat,
  EmbeddingsRequest,
} from '../../inference/domain/embeddings-request';
import type {
  LlmProvider,
  ProviderCallContext,
  ProviderChatStream,
  ProviderCompletion,
  ProviderEmbeddings,
} from '../domain/llm-provider';
import { ProviderInvalidResponseError } from '../domain/provider-invalid-response.error';
import { ProviderStatusError } from '../domain/provider-status.error';
import { toOpenAiChatRequest, toOpenAiChatStreamRequest } from './openai-chat-request';
import {
  openAiStreamChunksFrom,
  providerStreamEventsFrom,
  throwStreamFailure,
} from './openai-chat-stream';
import { toOpenAiEmbeddingsRequest } from './openai-embeddings-request';
import {
  completionFromOutcome,
  embeddingsFromOutcome,
  errorCodeOf,
  FIRST_ERROR_STATUS,
  type ProviderCallOutcome,
} from './provider-call-outcome';
import { StreamDeadline } from './stream-deadline';

const CHAT_COMPLETIONS_PATH = '/chat/completions';
const EMBEDDINGS_PATH = '/embeddings';
const REQUEST_ID_HEADER = 'x-request-id';
const JSON_MEDIA_TYPE = 'application/json';
const EVENT_STREAM_MEDIA_TYPE = 'text/event-stream';
const MAX_ERROR_BODY_BYTES = 64 * 1024;
const DEFAULT_ENCODING_FORMAT: EmbeddingEncodingFormat = 'float';

export interface OpenAiAdapterOptions {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly timeoutMs: number;
  readonly streamIdleTimeoutMs: number;
}

export class OpenAiAdapter implements LlmProvider {
  private readonly chatCompletionsUrl: string;
  private readonly embeddingsUrl: string;

  constructor(private readonly options: OpenAiAdapterOptions) {
    this.chatCompletionsUrl = options.baseUrl + CHAT_COMPLETIONS_PATH;
    this.embeddingsUrl = options.baseUrl + EMBEDDINGS_PATH;
  }

  async chat(request: ChatRequest, context: ProviderCallContext): Promise<ProviderCompletion> {
    return completionFromOutcome(
      await this.call(this.chatCompletionsUrl, toOpenAiChatRequest(request), context),
    );
  }

  async chatStream(
    request: ChatRequest,
    context: ProviderCallContext,
  ): Promise<ProviderChatStream> {
    const deadline = new StreamDeadline(
      { firstEventMs: this.options.timeoutMs, idleMs: this.options.streamIdleTimeoutMs },
      context.signal,
    );
    const sources = { caller: context.signal, deadline };
    deadline.awaitFirstEvent();
    try {
      const response = await this.post(
        this.chatCompletionsUrl,
        toOpenAiChatStreamRequest(request),
        EVENT_STREAM_MEDIA_TYPE,
        context.requestId,
        AbortSignal.any([context.signal, deadline.signal]),
      );
      const chunks = openAiStreamChunksFrom(await eventStreamBodyOf(response));
      const firstChunk = await chunks.next();
      if (firstChunk.done === true) {
        throw new ProviderInvalidResponseError();
      }
      deadline.eventReceived();
      return {
        model: firstChunk.value.model,
        providerRequestId: providerRequestIdOf(response),
        events: providerStreamEventsFrom(firstChunk.value, chunks, sources),
      };
    } catch (error) {
      deadline.clear();
      throwStreamFailure(error, sources);
    }
  }

  async embed(
    request: EmbeddingsRequest,
    context: ProviderCallContext,
  ): Promise<ProviderEmbeddings> {
    return embeddingsFromOutcome(
      await this.call(this.embeddingsUrl, toOpenAiEmbeddingsRequest(request), context),
      request.input.length,
      request.encodingFormat ?? DEFAULT_ENCODING_FORMAT,
    );
  }

  private async call(
    url: string,
    body: object,
    context: ProviderCallContext,
  ): Promise<ProviderCallOutcome> {
    const timeout = AbortSignal.timeout(this.options.timeoutMs);
    try {
      const response = await this.post(
        url,
        body,
        JSON_MEDIA_TYPE,
        context.requestId,
        AbortSignal.any([context.signal, timeout]),
      );
      return {
        kind: 'response',
        status: response.status,
        body: await bodyOf(response),
        providerRequestId: providerRequestIdOf(response),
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

  private post(
    url: string,
    body: object,
    accept: string,
    requestId: string,
    signal: AbortSignal,
  ): Promise<Response> {
    return fetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.options.apiKey}`,
        'content-type': JSON_MEDIA_TYPE,
        accept,
        [REQUEST_ID_HEADER]: requestId,
      },
      body: JSON.stringify(body),
      redirect: 'manual',
      signal,
    });
  }
}

async function eventStreamBodyOf(response: Response): Promise<ReadableStream<Uint8Array>> {
  if (response.status >= FIRST_ERROR_STATUS) {
    throw new ProviderStatusError(
      response.status,
      errorCodeOf(await textUpTo(response, MAX_ERROR_BODY_BYTES)),
    );
  }
  if (!response.ok || response.body === null || !isEventStream(response)) {
    await response.body?.cancel();
    throw new ProviderInvalidResponseError();
  }
  return response.body;
}

function isEventStream(response: Response): boolean {
  const [mediaType] = (response.headers.get('content-type') ?? '').split(';');
  return mediaType?.trim().toLowerCase() === EVENT_STREAM_MEDIA_TYPE;
}

function providerRequestIdOf(response: Response): string | undefined {
  return response.headers.get(REQUEST_ID_HEADER) ?? undefined;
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
