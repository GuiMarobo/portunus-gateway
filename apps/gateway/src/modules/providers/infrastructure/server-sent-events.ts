const MAX_EVENT_BYTES = 1024 * 1024;
const DEFAULT_EVENT = 'message';
const LINE_ENDS = /\r\n|\r|\n/g;

export interface ServerSentEvent {
  readonly event: string;
  readonly data: string;
}

export class ServerSentEventTooLargeError extends Error {
  override readonly name = 'ServerSentEventTooLargeError';

  constructor() {
    super(`server-sent event exceeds ${String(MAX_EVENT_BYTES)} bytes`);
  }
}

export async function* parseServerSentEvents(
  body: AsyncIterable<Uint8Array>,
): AsyncGenerator<ServerSentEvent, void, undefined> {
  const decoder = new TextDecoder();
  const lineBuffer = new LineBuffer();
  const pendingEvent = new PendingEvent();
  for await (const chunk of body) {
    for (const line of lineBuffer.linesCompletedBy(decoder.decode(chunk, { stream: true }))) {
      if (line !== '') {
        pendingEvent.addField(line);
        continue;
      }
      const event = pendingEvent.take();
      if (event !== undefined) {
        yield event;
      }
    }
    pendingEvent.assertFits(lineBuffer.partialLineBytes);
  }
}

class LineBuffer {
  private partialLine = '';
  private partialBytes = 0;
  private endedWithCarriageReturn = false;

  get partialLineBytes(): number {
    return this.partialBytes;
  }

  *linesCompletedBy(text: string): Generator<string, void, undefined> {
    if (text === '') {
      return;
    }
    const newText = this.endedWithCarriageReturn && text.startsWith('\n') ? text.slice(1) : text;
    this.endedWithCarriageReturn = text.endsWith('\r');
    let lineStart = 0;
    for (const lineEnd of newText.matchAll(LINE_ENDS)) {
      const line = this.partialLine + newText.slice(lineStart, lineEnd.index);
      this.partialLine = '';
      this.partialBytes = 0;
      lineStart = lineEnd.index + lineEnd[0].length;
      yield line;
    }
    const unfinishedText = newText.slice(lineStart);
    this.partialLine += unfinishedText;
    this.partialBytes += Buffer.byteLength(unfinishedText);
  }
}

class PendingEvent {
  private name = '';
  private dataLines: string[] = [];
  private retainedBytes = 0;

  addField(line: string): void {
    const lineBytes = Buffer.byteLength(line);
    this.assertFits(lineBytes);
    const { name, value } = fieldOf(line);
    if (name === 'data') {
      this.dataLines.push(value);
      this.retainedBytes += lineBytes;
    } else if (name === 'event') {
      this.name = value;
      this.retainedBytes += lineBytes;
    }
  }

  assertFits(additionalBytes: number): void {
    if (this.retainedBytes + additionalBytes > MAX_EVENT_BYTES) {
      throw new ServerSentEventTooLargeError();
    }
  }

  take(): ServerSentEvent | undefined {
    const { name, dataLines } = this;
    this.name = '';
    this.dataLines = [];
    this.retainedBytes = 0;
    return dataLines.length === 0
      ? undefined
      : { event: name === '' ? DEFAULT_EVENT : name, data: dataLines.join('\n') };
  }
}

function fieldOf(line: string): { readonly name: string; readonly value: string } {
  const colonSpaceIndex = line.indexOf(': ');
  if (colonSpaceIndex !== -1) {
    return { name: line.slice(0, colonSpaceIndex), value: line.slice(colonSpaceIndex + 2) };
  }
  const colonIndex = line.indexOf(':');
  if (colonIndex !== -1) {
    return { name: line.slice(0, colonIndex), value: line.slice(colonIndex + 1) };
  }
  return { name: line, value: '' };
}
