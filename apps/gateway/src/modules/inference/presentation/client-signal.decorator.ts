import type { ServerResponse } from 'node:http';
import type { Writable } from 'node:stream';
import { createParamDecorator, type ExecutionContext } from '@nestjs/common';

interface RawResponseHolder {
  readonly raw: ServerResponse;
}

export function clientSignalOf(response: Writable): AbortSignal {
  const client = new AbortController();
  if (response.destroyed) {
    client.abort();
    return client.signal;
  }
  response.once('close', () => {
    if (!response.writableFinished) {
      client.abort();
    }
  });
  return client.signal;
}

export const ClientSignal = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AbortSignal =>
    clientSignalOf(context.switchToHttp().getResponse<RawResponseHolder>().raw),
);
