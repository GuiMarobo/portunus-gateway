const PERCENT = 100;

function invalidReasons(name, stats) {
  const reasons = [];
  if (stats.requests === 0) {
    reasons.push(`${name}: no requests`);
  }
  if (stats.samples === 0) {
    reasons.push(`${name}: no latency samples`);
  }
  if (stats.errorRate > 0) {
    reasons.push(`${name}: error rate ${(stats.errorRate * PERCENT).toFixed(2)}%`);
  }
  if (stats.dropped > 0) {
    reasons.push(`${name}: ${String(stats.dropped)} dropped iterations`);
  }
  return reasons;
}

export function judgeOverhead(targets, goalMs) {
  const reasons = Object.entries(targets).flatMap(([name, stats]) => invalidReasons(name, stats));
  if (reasons.length > 0) {
    return { verdict: 'invalid', reasons };
  }
  const overheadP95 = targets.gateway.p95 - targets.direct.p95;
  return { verdict: overheadP95 < goalMs ? 'met' : 'NOT met', reasons };
}
