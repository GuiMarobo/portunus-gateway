import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PendingWrites } from './pending-writes';

const SETTLE_CEILING_MS = 2_000;

function writeTaking(milliseconds: number): () => Promise<void> {
  return () =>
    new Promise((resolve) => {
      setTimeout(resolve, milliseconds);
    });
}

describe('PendingWrites', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['waits for a write that finishes before the ceiling', 1_000, 1_000, 0],
    ['gives up at the ceiling on a write still running', 5_000, 2_000, 1],
  ])(
    'settling %s, reporting how many were left pending',
    async (_case, writeMs, settlesAtMs, leftPending) => {
      const pendingWrites = new PendingWrites(() => undefined);
      pendingWrites.track(writeTaking(writeMs));
      let outcome: number | undefined;

      void pendingWrites.settle(SETTLE_CEILING_MS).then((count) => (outcome = count));
      await vi.advanceTimersByTimeAsync(settlesAtMs - 1);
      const outcomeJustBefore = outcome;
      await vi.advanceTimersByTimeAsync(1);

      expect(outcomeJustBefore).toBeUndefined();
      expect(outcome).toBe(leftPending);
    },
  );
});
