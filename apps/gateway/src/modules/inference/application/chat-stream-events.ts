import type {
  FinishReason,
  ProviderStreamEvent,
  ProviderTokenUsage,
} from '../../providers/domain/llm-provider';
import { ProviderInvalidResponseError } from '../../providers/domain/provider-invalid-response.error';
import type { ChatStreamEvent } from '../domain/chat-stream';

export async function* chatStreamEventsFrom(
  providerEvents: AsyncIterable<ProviderStreamEvent>,
): AsyncGenerator<ChatStreamEvent, void, undefined> {
  let finishReason: FinishReason | undefined;
  let usage: ProviderTokenUsage | undefined;
  for await (const event of providerEvents) {
    switch (event.kind) {
      case 'content-delta':
        if (event.content !== '') {
          yield event;
        }
        break;
      case 'finish':
        finishReason = event.finishReason;
        break;
      case 'usage':
        usage = event.usage;
        break;
    }
  }
  if (finishReason === undefined) {
    throw new ProviderInvalidResponseError();
  }
  yield { kind: 'end', finishReason, usage };
}
