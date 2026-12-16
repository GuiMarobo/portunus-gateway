import type { MonotonicClock } from '../shared/domain/monotonic-clock';

export class SettableMonotonicClock implements MonotonicClock {
  private currentMs = 0;

  nowMs(): number {
    return this.currentMs;
  }

  advanceMs(elapsedMs: number): void {
    this.currentMs += elapsedMs;
  }
}
