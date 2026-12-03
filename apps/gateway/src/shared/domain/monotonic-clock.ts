export const MONOTONIC_CLOCK = Symbol('MonotonicClock');

export interface MonotonicClock {
  nowMs(): number;
}
