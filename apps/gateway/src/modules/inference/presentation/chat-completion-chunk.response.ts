import type { FinishReason } from '../../providers/domain/llm-provider';
import type { ChatStream, ChatStreamEvent } from '../domain/chat-stream';

const CHUNK_OBJECT = 'chat.completion.chunk';
const FIRST_CHOICE_INDEX = 0;
const DONE_EVENT = serverSentEvent('[DONE]');

interface ChunkDelta {
  readonly role?: 'assistant';
  readonly content?: string;
}

interface ChunkChoice {
  readonly delta: ChunkDelta;
  readonly finish_reason: FinishReason | null;
}

const ROLE_CHOICE: ChunkChoice = {
  delta: { role: 'assistant', content: '' },
  finish_reason: null,
};

export async function* toServerSentEvents(
  stream: ChatStream,
): AsyncGenerator<string, void, undefined> {
  yield chunkEvent(stream, ROLE_CHOICE);
  for await (const event of stream.events) {
    yield chunkEvent(stream, choiceOf(event));
  }
  yield DONE_EVENT;
}

function choiceOf(event: ChatStreamEvent): ChunkChoice {
  return event.kind === 'end'
    ? { delta: {}, finish_reason: event.finishReason }
    : { delta: { content: event.content }, finish_reason: null };
}

function chunkEvent({ id, created, model }: ChatStream, choice: ChunkChoice): string {
  return serverSentEvent(
    JSON.stringify({
      id,
      object: CHUNK_OBJECT,
      created,
      model,
      choices: [{ index: FIRST_CHOICE_INDEX, ...choice }],
    }),
  );
}

function serverSentEvent(data: string): string {
  return `data: ${data}\n\n`;
}
