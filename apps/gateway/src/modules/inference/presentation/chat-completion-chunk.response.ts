import type { FinishReason, ProviderTokenUsage } from '../../providers/domain/llm-provider';
import { ProviderError } from '../../providers/domain/provider.error';
import type { ChatStream, ChatStreamEvent } from '../domain/chat-stream';
import { toProviderFailureError } from './provider-failure.response';

const CHUNK_OBJECT = 'chat.completion.chunk';
const FIRST_CHOICE_INDEX = 0;
const DONE_EVENT = serverSentEvent('[DONE]');

export interface ChunkFormat {
  readonly includeUsage: boolean;
}

interface ChunkDelta {
  readonly role?: 'assistant';
  readonly content?: string;
}

interface ChunkChoice {
  readonly delta: ChunkDelta;
  readonly finish_reason: FinishReason | null;
}

interface IndexedChunkChoice extends ChunkChoice {
  readonly index: number;
}

interface ChunkUsage {
  readonly prompt_tokens: number;
  readonly completion_tokens: number;
  readonly total_tokens: number;
}

type UsageField = { readonly usage?: ChunkUsage | null };

const ROLE_CHOICE: ChunkChoice = {
  delta: { role: 'assistant', content: '' },
  finish_reason: null,
};

export async function* toServerSentEvents(
  stream: ChatStream,
  format: ChunkFormat,
): AsyncGenerator<string, void, undefined> {
  try {
    yield* chunkEventsOf(stream, format);
  } catch (error) {
    if (!(error instanceof ProviderError)) {
      throw error;
    }
    yield providerFailureEvent(error);
  }
}

function providerFailureEvent(failure: ProviderError): string {
  return serverSentEvent(JSON.stringify(toProviderFailureError(failure).toResponseBody()));
}

async function* chunkEventsOf(
  stream: ChatStream,
  format: ChunkFormat,
): AsyncGenerator<string, void, undefined> {
  const choiceUsageField: UsageField = format.includeUsage ? { usage: null } : {};
  yield choiceChunkEvent(stream, ROLE_CHOICE, choiceUsageField);
  let usage: ProviderTokenUsage | undefined;
  for await (const event of stream.events) {
    yield choiceChunkEvent(stream, choiceOf(event), choiceUsageField);
    if (event.kind === 'end') {
      usage = event.usage;
    }
  }
  if (format.includeUsage && usage !== undefined) {
    yield chunkEvent(stream, [], { usage: toChunkUsage(usage) });
  }
  yield DONE_EVENT;
}

function choiceOf(event: ChatStreamEvent): ChunkChoice {
  return event.kind === 'end'
    ? { delta: {}, finish_reason: event.finishReason }
    : { delta: { content: event.content }, finish_reason: null };
}

function toChunkUsage({ promptTokens, completionTokens }: ProviderTokenUsage): ChunkUsage {
  return {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: promptTokens + completionTokens,
  };
}

function choiceChunkEvent(stream: ChatStream, choice: ChunkChoice, usageField: UsageField): string {
  return chunkEvent(stream, [{ index: FIRST_CHOICE_INDEX, ...choice }], usageField);
}

function chunkEvent(
  { id, created, model }: ChatStream,
  choices: readonly IndexedChunkChoice[],
  usageField: UsageField,
): string {
  return serverSentEvent(
    JSON.stringify({ id, object: CHUNK_OBJECT, created, model, choices, ...usageField }),
  );
}

function serverSentEvent(data: string): string {
  return `data: ${data}\n\n`;
}
