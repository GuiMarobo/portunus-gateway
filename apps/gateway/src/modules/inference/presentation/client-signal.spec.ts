import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { clientSignalOf } from './client-signal.decorator';

function openResponse(): PassThrough {
  return new PassThrough().resume();
}

async function closeBeforeTheEnd(response: PassThrough): Promise<void> {
  const closed = once(response, 'close');
  response.destroy();
  await closed;
}

describe('clientSignalOf', () => {
  it('aborts when the response closes before it was fully written', async () => {
    const response = openResponse();
    const signal = clientSignalOf(response);
    expect(signal.aborted).toBe(false);

    await closeBeforeTheEnd(response);

    expect(signal.aborted).toBe(true);
  });

  it('stays quiet when the response closes after it was fully written, and lets go of it', async () => {
    const response = openResponse();
    const listenersBefore = response.listenerCount('close');
    const signal = clientSignalOf(response);
    expect(response.listenerCount('close')).toBe(listenersBefore + 1);

    const closed = once(response, 'close');
    response.end('answer');
    await closed;

    expect(signal.aborted).toBe(false);
    expect(response.listenerCount('close')).toBe(listenersBefore);
  });

  it('is already aborted when the client left before the handler asked for the signal', async () => {
    const response = openResponse();
    await closeBeforeTheEnd(response);

    expect(clientSignalOf(response).aborted).toBe(true);
  });
});
