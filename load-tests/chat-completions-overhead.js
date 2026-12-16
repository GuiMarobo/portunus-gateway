import exec from 'k6/execution';
import http from 'k6/http';
import { Counter, Rate, Trend } from 'k6/metrics';
import { judgeOverhead } from './overhead-verdict.js';

const GATEWAY_URL = __ENV.GATEWAY_URL || 'http://host.docker.internal:3000';
const MOCK_URL = __ENV.MOCK_URL || 'http://host.docker.internal:3001';
const ADMIN_API_KEY = __ENV.ADMIN_API_KEY || '';
const MOCK_LATENCY_MS = Number(__ENV.MOCK_LATENCY_MS || 50);
const RATE_PER_SECOND = Number(__ENV.RATE || 200);
const WARMUP_SECONDS = Number(__ENV.WARMUP_SECONDS || 15);
const MEASURED_SECONDS = Number(__ENV.MEASURED_SECONDS || 60);
const PAUSE_BETWEEN_TARGETS_SECONDS = 5;
const OVERHEAD_P95_GOAL_MS = 20;
const REQUEST_TIMEOUT = '10s';
const MOCK_API_KEY = 'k6-load-test';
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_CONFLICT = 409;
const LOAD_ALIAS = 'k6-overhead';
const LOAD_TARGET = { provider: 'mock', model: 'mock-k6-overhead' };
const LOAD_PRICE = { input_usd_per_1m: '0.15', output_usd_per_1m: '0.60' };
const COST_HEADER = 'X-Gateway-Cost-Usd';
const PRE_ALLOCATED_VUS_PER_REQUEST_PER_SECOND = 0.25;
const MAX_VUS_PER_REQUEST_PER_SECOND = 1;
const MIN_PRE_ALLOCATED_VUS = 20;
const MIN_MAX_VUS = 100;

const DIRECT = 'direct';
const GATEWAY = 'gateway';
const TARGETS = [DIRECT, GATEWAY];

const CHAT_BODY = JSON.stringify({
  model: LOAD_ALIAS,
  messages: [
    { role: 'system', content: 'You are a concise assistant.' },
    { role: 'user', content: 'Explain in one paragraph what an API gateway does.' },
  ],
});

const latency = {
  [DIRECT]: new Trend('latency_direct', true),
  [GATEWAY]: new Trend('latency_gateway', true),
};
const errors = {
  [DIRECT]: new Rate('errors_direct'),
  [GATEWAY]: new Rate('errors_gateway'),
};
const completed = {
  [DIRECT]: new Counter('requests_direct'),
  [GATEWAY]: new Counter('requests_gateway'),
};

function arrivalRate(execName, startSeconds, durationSeconds) {
  return {
    executor: 'constant-arrival-rate',
    exec: execName,
    rate: RATE_PER_SECOND,
    timeUnit: '1s',
    duration: `${String(durationSeconds)}s`,
    startTime: `${String(startSeconds)}s`,
    preAllocatedVUs: Math.max(
      MIN_PRE_ALLOCATED_VUS,
      Math.ceil(RATE_PER_SECOND * PRE_ALLOCATED_VUS_PER_REQUEST_PER_SECOND),
    ),
    maxVUs: Math.max(MIN_MAX_VUS, Math.ceil(RATE_PER_SECOND * MAX_VUS_PER_REQUEST_PER_SECOND)),
    gracefulStop: '5s',
  };
}

function scenariosInSequence() {
  const targetSeconds = WARMUP_SECONDS + MEASURED_SECONDS + PAUSE_BETWEEN_TARGETS_SECONDS;
  const scenarios = {};
  TARGETS.forEach((target, index) => {
    const start = index * targetSeconds;
    scenarios[`${target}_warmup`] = arrivalRate(`${target}Warmup`, start, WARMUP_SECONDS);
    scenarios[target] = arrivalRate(target, start + WARMUP_SECONDS, MEASURED_SECONDS);
  });
  return scenarios;
}

export const options = {
  scenarios: scenariosInSequence(),
  summaryTrendStats: ['p(50)', 'p(95)', 'p(99)', 'max', 'count'],
  thresholds: {
    requests_direct: ['count>0'],
    requests_gateway: ['count>0'],
    errors_direct: ['rate==0'],
    errors_gateway: ['rate==0'],
    'dropped_iterations{scenario:direct}': ['count==0'],
    'dropped_iterations{scenario:gateway}': ['count==0'],
  },
};

function callDirect() {
  return http.post(
    `${MOCK_URL}/scenarios/latency=${String(MOCK_LATENCY_MS)}/v1/chat/completions`,
    CHAT_BODY,
    {
      headers: { authorization: `Bearer ${MOCK_API_KEY}`, 'content-type': 'application/json' },
      timeout: REQUEST_TIMEOUT,
    },
  );
}

function callGateway(apiKey) {
  return http.post(`${GATEWAY_URL}/v1/chat/completions`, CHAT_BODY, {
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    timeout: REQUEST_TIMEOUT,
  });
}

function isCompletion(response) {
  return (
    response.status === HTTP_OK &&
    typeof response.body === 'string' &&
    response.body.includes('"chat.completion"')
  );
}

function record(target, response) {
  const succeeded = isCompletion(response);
  errors[target].add(!succeeded);
  completed[target].add(1);
  if (succeeded) {
    latency[target].add(response.timings.duration);
  }
}

function adminRequest(method, path, body, expectedStatuses) {
  const response = http.request(method, `${GATEWAY_URL}${path}`, JSON.stringify(body), {
    headers: { authorization: `Bearer ${ADMIN_API_KEY}`, 'content-type': 'application/json' },
  });
  if (!expectedStatuses.includes(response.status)) {
    exec.test.abort(`${method} ${path} answered ${String(response.status)}: ${response.body}`);
  }
  return response;
}

function adminPost(path, body) {
  return adminRequest('POST', path, body, [HTTP_CREATED]).json();
}

function catalogPricedAlias() {
  const targets = [LOAD_TARGET];
  const created = adminRequest('POST', '/admin/aliases', { name: LOAD_ALIAS, targets }, [
    HTTP_CREATED,
    HTTP_CONFLICT,
  ]);
  if (created.status === HTTP_CONFLICT) {
    adminRequest('PUT', `/admin/aliases/${LOAD_ALIAS}/targets`, { targets }, [HTTP_OK]);
  }
  adminPost('/admin/prices', { ...LOAD_TARGET, ...LOAD_PRICE });
}

function abortUnlessPriced(response) {
  if (response.headers[COST_HEADER] === undefined) {
    exec.test.abort(
      `the gateway answered without ${COST_HEADER}: the alias ${LOAD_ALIAS} has no price`,
    );
  }
}

function abortUnlessMockLatencyApplies(target, response) {
  if (!isCompletion(response)) {
    exec.test.abort(`${target} answered ${String(response.status)}: ${response.body}`);
  }
  if (response.timings.duration < MOCK_LATENCY_MS) {
    exec.test.abort(
      `${target} answered in ${response.timings.duration.toFixed(1)} ms, below the mock latency of ${String(MOCK_LATENCY_MS)} ms: ` +
        `start the gateway with MOCK_PROVIDER_BASE_URL=http://localhost:3001/scenarios/latency=${String(MOCK_LATENCY_MS)}/v1`,
    );
  }
}

export function setup() {
  if (ADMIN_API_KEY === '') {
    exec.test.abort('ADMIN_API_KEY must be set (the same value the gateway uses)');
  }
  const tenant = adminPost('/admin/tenants', { name: `k6-overhead-${String(Date.now())}` });
  const issued = adminPost(`/admin/tenants/${tenant.id}/api-keys`, { name: 'k6-overhead' });
  catalogPricedAlias();
  abortUnlessMockLatencyApplies(DIRECT, callDirect());
  const gatewayResponse = callGateway(issued.key);
  abortUnlessMockLatencyApplies(GATEWAY, gatewayResponse);
  abortUnlessPriced(gatewayResponse);
  return { apiKey: issued.key };
}

export function directWarmup() {
  callDirect();
}

export function direct() {
  record(DIRECT, callDirect());
}

export function gatewayWarmup(data) {
  callGateway(data.apiKey);
}

export function gateway(data) {
  record(GATEWAY, callGateway(data.apiKey));
}

function valueOf(data, metric, stat) {
  const found = data.metrics[metric];
  return found === undefined ? 0 : found.values[stat];
}

function milliseconds(value) {
  return value.toFixed(1).padStart(9);
}

function summarizeTarget(data, target) {
  const requests = valueOf(data, `requests_${target}`, 'count');
  return {
    p50: valueOf(data, `latency_${target}`, 'p(50)'),
    p95: valueOf(data, `latency_${target}`, 'p(95)'),
    p99: valueOf(data, `latency_${target}`, 'p(99)'),
    max: valueOf(data, `latency_${target}`, 'max'),
    requestsPerSecond: requests / MEASURED_SECONDS,
    errorRate: valueOf(data, `errors_${target}`, 'rate'),
    requests,
    samples: valueOf(data, `latency_${target}`, 'count'),
    dropped: valueOf(data, `dropped_iterations{scenario:${target}}`, 'count'),
  };
}

function targetLine(name, stats) {
  return [
    name.padEnd(9),
    milliseconds(stats.p50),
    milliseconds(stats.p95),
    milliseconds(stats.p99),
    milliseconds(stats.max),
    stats.requestsPerSecond.toFixed(1).padStart(8),
    `${(stats.errorRate * 100).toFixed(2)}%`.padStart(8),
    String(stats.requests).padStart(8),
    String(stats.dropped).padStart(8),
  ].join(' ');
}

export function handleSummary(data) {
  const direct = summarizeTarget(data, DIRECT);
  const gateway = summarizeTarget(data, GATEWAY);
  const overheadP95 = gateway.p95 - direct.p95;
  const { verdict, reasons } = judgeOverhead({ direct, gateway }, OVERHEAD_P95_GOAL_MS);
  const lines = [
    '',
    `chat completions overhead: ${String(RATE_PER_SECOND)} req/s, mock latency ${String(MOCK_LATENCY_MS)} ms, ` +
      `warm-up ${String(WARMUP_SECONDS)} s, measured ${String(MEASURED_SECONDS)} s per target`,
    '',
    'target      p50 ms    p95 ms    p99 ms    max ms    req/s   errors     reqs  dropped',
    targetLine(DIRECT, direct),
    targetLine(GATEWAY, gateway),
    [
      'overhead '.padEnd(9),
      milliseconds(gateway.p50 - direct.p50),
      milliseconds(overheadP95),
      milliseconds(gateway.p99 - direct.p99),
    ].join(' '),
    '',
    `overhead p95 goal (< ${String(OVERHEAD_P95_GOAL_MS)} ms): ${verdict}`,
    ...reasons.map((reason) => `  ${reason}`),
    '',
  ];
  return { stdout: lines.join('\n') };
}
