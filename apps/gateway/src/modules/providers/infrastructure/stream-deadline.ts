export interface StreamTimeouts {
  readonly firstEventMs: number;
  readonly idleMs: number;
}

export class StreamDeadline {
  private readonly expiry = new AbortController();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly timeouts: StreamTimeouts,
    caller: AbortSignal,
  ) {
    caller.addEventListener(
      'abort',
      () => {
        this.clear();
      },
      { once: true },
    );
  }

  get signal(): AbortSignal {
    return this.expiry.signal;
  }

  get expired(): boolean {
    return this.expiry.signal.aborted;
  }

  awaitFirstEvent(): void {
    this.expireIn(this.timeouts.firstEventMs);
  }

  eventReceived(): void {
    this.expireIn(this.timeouts.idleMs);
  }

  clear(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private expireIn(milliseconds: number): void {
    this.clear();
    this.timer = setTimeout(() => {
      this.expiry.abort();
    }, milliseconds);
  }
}
