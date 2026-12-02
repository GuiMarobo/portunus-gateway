import { describe, expect, it } from 'vitest';
import { oncePerInterval } from './once-per-interval';

const INTERVAL_MS = 10_000;

describe('oncePerInterval', () => {
  it('runs the first call, skips calls inside the interval and runs again once it has passed, telling how many it skipped', () => {
    let nowMs = 0;
    const runs: { value: string; skipped: number }[] = [];
    const warn = oncePerInterval<string>(
      (value, skipped) => runs.push({ value, skipped }),
      INTERVAL_MS,
      () => nowMs,
    );

    for (const [atMs, value] of [
      [0, 'first'],
      [1_000, 'inside'],
      [9_999, 'just before the interval ends'],
      [10_000, 'interval passed'],
      [10_001, 'inside the next interval'],
    ] as const) {
      nowMs = atMs;
      warn(value);
    }

    expect(runs).toEqual([
      { value: 'first', skipped: 0 },
      { value: 'interval passed', skipped: 2 },
    ]);
  });
});
