export type WriteFailureHandler = (error: unknown) => void;

export class PendingWrites {
  private readonly inFlight = new Set<Promise<void>>();

  constructor(private readonly onFailure: WriteFailureHandler) {}

  track(write: () => Promise<void>): void {
    const tracked = new Promise<void>((resolve) => {
      resolve(write());
    })
      .catch(this.onFailure)
      .finally(() => {
        this.inFlight.delete(tracked);
      });
    this.inFlight.add(tracked);
  }

  async settle(timeoutMs: number): Promise<number> {
    let ceiling: NodeJS.Timeout | undefined;
    const ceilingReached = new Promise<void>((resolve) => {
      ceiling = setTimeout(resolve, timeoutMs);
    });
    await Promise.race([Promise.all(this.inFlight), ceilingReached]);
    clearTimeout(ceiling);
    return this.inFlight.size;
  }
}
