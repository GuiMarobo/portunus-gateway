import { performance } from 'node:perf_hooks';
import type { MonotonicClock } from '../domain/monotonic-clock';

export class PerformanceMonotonicClock implements MonotonicClock {
  nowMs(): number {
    return performance.now();
  }
}
