import type { ProviderStreamEvent } from '../domain/llm-provider';
import { ProviderInvalidResponseError } from '../domain/provider-invalid-response.error';
import { ProviderNetworkError } from '../domain/provider-network.error';
import { ProviderTimeoutError } from '../domain/provider-timeout.error';
import { type OpenAiStreamData, openAiStreamDataFrom } from './openai-stream-data';
import { type OpenAiStreamPhase, phaseAfter } from './openai-stream-phase';
import { parseServerSentEvents, ServerSentEventTooLargeError } from './server-sent-events';

export type OpenAiStreamChunk = Extract<OpenAiStreamData, { kind: 'chunk' }>;

export type OpenAiStreamChunks = AsyncGenerator<OpenAiStreamChunk, void, undefined>;

export interface StreamAbortSignals {
  readonly caller: AbortSignal;
  readonly firstEventDeadline: AbortSignal;
}

export async function* openAiStreamChunksFrom(
  body: ReadableStream<Uint8Array>,
): OpenAiStreamChunks {
  let phase: OpenAiStreamPhase = 'generating';
  for await (const { data } of parseServerSentEvents(bytesOf(body))) {
    const streamData = openAiStreamDataFrom(data);
    if (streamData.kind === 'done') {
      phaseAfter(phase, 'done');
      return;
    }
    for (const event of streamData.events) {
      phase = phaseAfter(phase, event.kind);
    }
    yield streamData;
  }
  phaseAfter(phase, 'body-end');
}

export async function* providerStreamEventsFrom(
  firstChunk: OpenAiStreamChunk,
  followingChunks: OpenAiStreamChunks,
  signals: StreamAbortSignals,
): AsyncGenerator<ProviderStreamEvent, void, undefined> {
  try {
    yield* eventsUnlessAborted(firstChunk, signals.caller);
    for await (const chunk of followingChunks) {
      yield* eventsUnlessAborted(chunk, signals.caller);
    }
  } catch (error) {
    throwStreamFailure(error, signals);
  } finally {
    await followingChunks.return();
  }
}

export function throwStreamFailure(error: unknown, signals: StreamAbortSignals): never {
  signals.caller.throwIfAborted();
  if (signals.firstEventDeadline.aborted) {
    throw new ProviderTimeoutError();
  }
  if (error instanceof TypeError) {
    throw new ProviderNetworkError();
  }
  if (error instanceof ServerSentEventTooLargeError) {
    throw new ProviderInvalidResponseError();
  }
  throw error;
}

function* eventsUnlessAborted(
  { events }: OpenAiStreamChunk,
  caller: AbortSignal,
): Generator<ProviderStreamEvent, void, undefined> {
  for (const event of events) {
    caller.throwIfAborted();
    yield event;
  }
}

async function* bytesOf(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<Uint8Array, void, undefined> {
  const reader: ReadableStreamDefaultReader<Uint8Array> = body.getReader();
  try {
    for (let read = await reader.read(); !read.done; read = await reader.read()) {
      yield read.value;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
