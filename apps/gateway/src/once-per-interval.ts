export const DEGRADED_DEPENDENCY_LOG_INTERVAL_MS = 10_000;

export type IntervalAction<TValue> = (value: TValue, skipped: number) => void;

export function oncePerInterval<TValue>(
  action: IntervalAction<TValue>,
  intervalMs: number,
  nowMs: () => number,
): (value: TValue) => void {
  let lastRunMs: number | undefined;
  let skipped = 0;
  return (value) => {
    const currentMs = nowMs();
    if (lastRunMs !== undefined && currentMs - lastRunMs < intervalMs) {
      skipped += 1;
      return;
    }
    action(value, skipped);
    lastRunMs = currentMs;
    skipped = 0;
  };
}
