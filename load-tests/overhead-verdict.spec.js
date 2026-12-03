import { describe, expect, it } from 'vitest';
import { judgeOverhead } from './overhead-verdict.js';

const GOAL_MS = 20;

const clean = { requests: 12000, samples: 12000, errorRate: 0, dropped: 0, p95: 52 };
const missing = { requests: 0, samples: 0, errorRate: 0, dropped: 0, p95: 0 };

describe('judgeOverhead', () => {
  it.each([
    ['well under the goal', 57, 'met'],
    ['exactly at the goal', 72, 'NOT met'],
    ['above the goal', 77, 'NOT met'],
  ])('with clean samples and a gateway p95 %s, the goal is %s', (_case, gatewayP95, verdict) => {
    expect(
      judgeOverhead({ direct: clean, gateway: { ...clean, p95: gatewayP95 } }, GOAL_MS),
    ).toEqual({ verdict, reasons: [] });
  });

  it.each([
    [
      'the gateway never answered',
      { direct: clean, gateway: missing },
      ['gateway: no requests', 'gateway: no latency samples'],
    ],
    [
      'the gateway answered only errors',
      { direct: clean, gateway: { ...clean, samples: 0, errorRate: 1 } },
      ['gateway: no latency samples', 'gateway: error rate 100.00%'],
    ],
    [
      'the gateway failed some requests',
      { direct: clean, gateway: { ...clean, errorRate: 0.0125 } },
      ['gateway: error rate 1.25%'],
    ],
    [
      'the direct target dropped iterations',
      { direct: { ...clean, dropped: 3 }, gateway: clean },
      ['direct: 3 dropped iterations'],
    ],
  ])('is invalid when %s', (_case, targets, reasons) => {
    expect(judgeOverhead(targets, GOAL_MS)).toEqual({ verdict: 'invalid', reasons });
  });
});
