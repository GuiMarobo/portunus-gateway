import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import OpenAI, { APIError, APIUserAbortError, BadRequestError, NotFoundError } from 'openai';
import { z } from 'zod';

const DEFAULT_GATEWAY_URL = 'http://localhost:3000';
const ADMIN_API_KEY_VARIABLE = 'ADMIN_API_KEY';
const OPENAI_API_KEY_VARIABLE = 'OPENAI_API_KEY';
const TENANT_NAME_PREFIX = 'ready-demo-';
const DEMO_KEY_NAME = 'ready-demo';
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_NO_CONTENT = 204;
const HTTP_UNAUTHORIZED = 401;
const HTTP_CONFLICT = 409;
const INVALID_API_KEY_CODE = 'invalid_api_key';
const MODEL_NOT_FOUND_CODE = 'model_not_found';
const MODEL_PARAM = 'model';
const NOT_AN_ALIAS = 'gpt-4o-mini';
const MOCK_PROVIDER = 'mock';
const OPENAI_PROVIDER = 'openai';
const PROVIDER_HEADER = 'x-gateway-provider';
const COST_HEADER = 'x-gateway-cost-usd';
const COMPLETION_ID_PREFIX = 'chatcmpl-';
const OUT_OF_RANGE_TEMPERATURE = 5;
const OUT_OF_RANGE_PARAM = 'temperature';
const DEMO_MESSAGES = [
  { role: 'system', content: 'You are a concise assistant.' },
  { role: 'user', content: 'Say hello to the Portunus gateway.' },
] as const;
const EMBEDDINGS_INPUT = ['Portunus routes every call.', 'Each call has a cost.'];
const MICRO_USD_PER_DOLLAR = 1_000_000n;
const TOKENS_PER_PRICE_UNIT = 1_000_000n;
const MICRO_USD_DIGITS = 6;
const DOLLARS_FORMAT = /^(\d+)(?:\.(\d{1,6}))?$/;
const EXIT_FAILURE = 1;
const GATEWAY_LOG_FILE_VARIABLE = 'GATEWAY_LOG_FILE';
const SLOW_GATEWAY_LOG_FILE_VARIABLE = 'SLOW_GATEWAY_LOG_FILE';
const REQUEST_ID_HEADER = 'x-request-id';
const CONTENT_TYPE_HEADER = 'content-type';
const EVENT_STREAM_TYPE = 'text/event-stream';
const ASSISTANT_ROLE = 'assistant';
const FINISH_REASONS: readonly string[] = ['stop', 'length'];
const PROVIDER_ERROR_CODE = 'provider_error';
const COMPLETED_MESSAGE = 'inference completed';
const STREAM_FAILED_MESSAGE = 'inference stream failed';
const CANCELLED_MESSAGE = 'inference cancelled';
const MOCK_CLIENT_CLOSED_MESSAGE = 'client closed the connection before the response finished';
const ABORT_AFTER_DELTAS = 2;
const LOG_POLL_INTERVAL_MS = 250;
const LOG_POLL_ATTEMPTS = 40;
const LOG_READ_MAX_BYTES = 64 * 1024 * 1024;
const REPOSITORY_ROOT = new URL('../../../../', import.meta.url);
const COMPOSE_SCRIPT = 'scripts/compose.mjs';
const MOCK_SERVICE = 'mock-provider';
const MOCK_LOG_WINDOW = '10m';
const SLOW_SCENARIO_URL =
  'http://localhost:3001/scenarios/chunk-delay=300;error=stream-cut;cut-after=6/v1';

interface DemoAlias {
  readonly name: string;
  readonly provider: string;
  readonly model: string;
  readonly price: DollarPrice;
}

interface DollarPrice {
  readonly input: string;
  readonly output: string;
}

const RAPIDO: DemoAlias = {
  name: 'rapido',
  provider: MOCK_PROVIDER,
  model: 'mock-small',
  price: { input: '0.15', output: '0.60' },
};
const INTELIGENTE: DemoAlias = {
  name: 'inteligente',
  provider: MOCK_PROVIDER,
  model: 'mock-large',
  price: { input: '2.50', output: '10.00' },
};
const VETORES: DemoAlias = {
  name: 'vetores',
  provider: MOCK_PROVIDER,
  model: 'mock-embed',
  price: { input: '0.02', output: '0' },
};
const OPENAI_MINI: DemoAlias = {
  name: 'openai-mini',
  provider: OPENAI_PROVIDER,
  model: 'gpt-4o-mini',
  price: { input: '0.15', output: '0.60' },
};
const RAPIDO_NEW_PRICE: DollarPrice = { input: '0.30', output: '1.20' };

const createdTenantSchema = z.object({ id: z.string(), name: z.string() });
const issuedKeySchema = z.object({ id: z.string(), key: z.string(), key_prefix: z.string() });
const providerListSchema = z.object({
  data: z.array(z.object({ slug: z.string(), configured: z.boolean() })),
});
const aliasSchema = z.object({
  name: z.string(),
  targets: z.array(z.object({ provider: z.string(), model: z.string() })),
});
const priceSchema = z.object({
  id: z.string(),
  input_usd_per_1m: z.string(),
  output_usd_per_1m: z.string(),
  valid_from: z.string(),
  valid_until: z.string().nullable(),
});
const priceListSchema = z.object({ data: z.array(priceSchema) });
const logEntrySchema = z.looseObject({ msg: z.string() });

type CreatedTenant = z.infer<typeof createdTenantSchema>;
type IssuedKey = z.infer<typeof issuedKeySchema>;
type ProviderList = z.infer<typeof providerListSchema>;
type Alias = z.infer<typeof aliasSchema>;
type Price = z.infer<typeof priceSchema>;
type LogEntry = z.infer<typeof logEntrySchema>;
type ChatChunk = OpenAI.Chat.Completions.ChatCompletionChunk;

interface TokenUsage {
  readonly input: number;
  readonly output: number;
}

interface ServedCall {
  readonly model: string;
  readonly provider: string | null;
  readonly cost: string | null;
  readonly usage: TokenUsage;
}

interface StepOutcome<TValue> {
  readonly value: TValue;
  readonly detail: string;
}

class DemoStepFailed extends Error {
  override readonly name = 'DemoStepFailed';
}

class DemoAborted extends Error {
  override readonly name = 'DemoAborted';
}

class LogUnavailable extends Error {
  override readonly name = 'LogUnavailable';
}

interface StreamedCall {
  readonly requestId: string;
  readonly provider: string | null;
  readonly cost: string | null;
  readonly contentType: string | null;
  readonly chunks: readonly ChatChunk[];
  readonly text: string;
}

interface InterruptedStream {
  readonly requestId: string;
  readonly deltas: number;
  readonly error: unknown;
}

class AdminClient {
  private readonly gatewayUrl: string;
  private readonly adminKey: string;

  constructor(gatewayUrl: string, adminKey: string) {
    this.gatewayUrl = gatewayUrl;
    this.adminKey = adminKey;
  }

  async createTenant(name: string): Promise<CreatedTenant> {
    const body = await this.send('POST', '/admin/tenants', [HTTP_CREATED], { name });
    return createdTenantSchema.parse(body.json);
  }

  async issueKey(tenantId: string): Promise<IssuedKey> {
    const path = `/admin/tenants/${tenantId}/api-keys`;
    const body = await this.send('POST', path, [HTTP_CREATED], { name: DEMO_KEY_NAME });
    return issuedKeySchema.parse(body.json);
  }

  async revokeKey(tenantId: string, keyId: string): Promise<void> {
    await this.send('DELETE', `/admin/tenants/${tenantId}/api-keys/${keyId}`, [HTTP_NO_CONTENT]);
  }

  async listProviders(): Promise<ProviderList> {
    const body = await this.send('GET', '/admin/providers', [HTTP_OK]);
    return providerListSchema.parse(body.json);
  }

  async putAlias(alias: DemoAlias): Promise<StepOutcome<Alias>> {
    const targets = [{ provider: alias.provider, model: alias.model }];
    const created = await this.send('POST', '/admin/aliases', [HTTP_CREATED, HTTP_CONFLICT], {
      name: alias.name,
      targets,
    });
    if (created.status === HTTP_CREATED) {
      return { value: aliasSchema.parse(created.json), detail: '201 created' };
    }
    const replaced = await this.send('PUT', `/admin/aliases/${alias.name}/targets`, [HTTP_OK], {
      targets,
    });
    return {
      value: aliasSchema.parse(replaced.json),
      detail: '409 already existed, targets replaced with 200',
    };
  }

  async registerPrice(alias: DemoAlias, price: DollarPrice): Promise<Price> {
    const body = await this.send('POST', '/admin/prices', [HTTP_CREATED], {
      provider: alias.provider,
      model: alias.model,
      input_usd_per_1m: price.input,
      output_usd_per_1m: price.output,
    });
    return priceSchema.parse(body.json);
  }

  async priceHistory(alias: DemoAlias): Promise<Price[]> {
    const query = new URLSearchParams({ provider: alias.provider, model: alias.model });
    const body = await this.send('GET', `/admin/prices?${query.toString()}`, [HTTP_OK]);
    return priceListSchema.parse(body.json).data;
  }

  private async send(
    method: string,
    path: string,
    expectedStatuses: readonly number[],
    body?: object,
  ): Promise<{ status: number; json: unknown }> {
    const response = await fetch(new URL(path, this.gatewayUrl), {
      method,
      headers: {
        authorization: `Bearer ${this.adminKey}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!expectedStatuses.includes(response.status)) {
      throw new DemoStepFailed(
        `${method} ${path} answered ${String(response.status)}: ${await response.text()}`,
      );
    }
    const json: unknown = response.status === HTTP_NO_CONTENT ? undefined : await response.json();
    return { status: response.status, json };
  }
}

function microUsdOf(dollars: string): bigint {
  const match = DOLLARS_FORMAT.exec(dollars);
  if (match === null) {
    throw new DemoStepFailed(`not a dollar amount: ${dollars}`);
  }
  const [, whole = '0', fraction = ''] = match;
  return BigInt(whole) * MICRO_USD_PER_DOLLAR + BigInt(fraction.padEnd(MICRO_USD_DIGITS, '0'));
}

function divideHalfEven(numerator: bigint, divisor: bigint): bigint {
  const quotient = numerator / divisor;
  const twiceRemainder = (numerator % divisor) * 2n;
  const isOdd = quotient % 2n === 1n;
  if (twiceRemainder > divisor || (twiceRemainder === divisor && isOdd)) {
    return quotient + 1n;
  }
  return quotient;
}

function dollarsOf(microUsd: bigint): string {
  const fraction = (microUsd % MICRO_USD_PER_DOLLAR).toString().padStart(MICRO_USD_DIGITS, '0');
  return `${String(microUsd / MICRO_USD_PER_DOLLAR)}.${fraction}`;
}

function microUsdCostByHand(usage: TokenUsage, price: DollarPrice): bigint {
  const numerator =
    BigInt(usage.input) * microUsdOf(price.input) + BigInt(usage.output) * microUsdOf(price.output);
  return divideHalfEven(numerator, TOKENS_PER_PRICE_UNIT);
}

function costByHand(usage: TokenUsage, price: DollarPrice): string {
  return dollarsOf(microUsdCostByHand(usage, price));
}

function priceOf(price: Price): DollarPrice {
  return { input: price.input_usd_per_1m, output: price.output_usd_per_1m };
}

function sdkWith(gatewayUrl: string, apiKey: string): OpenAI {
  return new OpenAI({ baseURL: new URL('/v1', gatewayUrl).href, apiKey, maxRetries: 0 });
}

function describeCall(alias: string, call: ServedCall): string {
  return [
    `alias=${alias} model=${call.model} ${PROVIDER_HEADER}=${String(call.provider)}`,
    `usage=${String(call.usage.input)}+${String(call.usage.output)} tokens`,
    `${COST_HEADER}=${String(call.cost)}`,
  ].join(' ');
}

function ensureCostMatches(call: ServedCall, price: DollarPrice): string {
  const expected = costByHand(call.usage, price);
  if (call.cost !== expected) {
    throw new DemoStepFailed(
      `cost header ${String(call.cost)} differs from the price by hand ${expected}`,
    );
  }
  return `(= ${String(call.usage.input)}×${price.input} + ${String(call.usage.output)}×${price.output} per 1M, half-even)`;
}

async function completeChat(sdk: OpenAI, alias: DemoAlias): Promise<ServedCall> {
  const { data: completion, response } = await sdk.chat.completions
    .create({ model: alias.name, messages: [...DEMO_MESSAGES] })
    .withResponse();
  if (!completion.id.startsWith(COMPLETION_ID_PREFIX) || completion.model !== alias.model) {
    throw new DemoStepFailed(`unexpected completion: ${JSON.stringify(completion)}`);
  }
  return {
    model: completion.model,
    provider: response.headers.get(PROVIDER_HEADER),
    cost: response.headers.get(COST_HEADER),
    usage: {
      input: completion.usage?.prompt_tokens ?? 0,
      output: completion.usage?.completion_tokens ?? 0,
    },
  };
}

async function chatAtPrice(
  sdk: OpenAI,
  alias: DemoAlias,
  price: DollarPrice,
): Promise<StepOutcome<ServedCall>> {
  const call = await completeChat(sdk, alias);
  return {
    value: call,
    detail: `${describeCall(alias.name, call)} ${ensureCostMatches(call, price)}`,
  };
}

async function createEmbeddings(sdk: OpenAI): Promise<StepOutcome<undefined>> {
  const { data: list, response } = await sdk.embeddings
    .create({ model: VETORES.name, input: EMBEDDINGS_INPUT })
    .withResponse();
  const call: ServedCall = {
    model: list.model,
    provider: response.headers.get(PROVIDER_HEADER),
    cost: response.headers.get(COST_HEADER),
    usage: { input: list.usage.prompt_tokens, output: 0 },
  };
  const dimensions = list.data.map((item) => item.embedding.length).join(',');
  return {
    value: undefined,
    detail: `${String(list.data.length)} vectors of ${dimensions} floats (sent as base64, decoded by the SDK) ${describeCall(VETORES.name, call)} ${ensureCostMatches(call, VETORES.price)}`,
  };
}

async function listModels(sdk: OpenAI): Promise<StepOutcome<undefined>> {
  const page = await sdk.models.list();
  const ids = page.data.map((model) => model.id);
  const missing = [RAPIDO, INTELIGENTE, VETORES].filter((alias) => !ids.includes(alias.name));
  if (missing.length > 0) {
    throw new DemoStepFailed(`aliases missing from models.list(): ${ids.join(', ')}`);
  }
  return {
    value: undefined,
    detail: `${String(ids.length)} aliases: ${ids.join(', ')} (owned_by=${String(page.data[0]?.owned_by)})`,
  };
}

function demoRequestId(purpose: string): string {
  return `ready-demo-${purpose}-${randomUUID()}`;
}

function streamRequest(alias: DemoAlias, includeUsage: boolean) {
  return {
    model: alias.name,
    messages: [...DEMO_MESSAGES],
    stream: true as const,
    ...(includeUsage ? { stream_options: { include_usage: true } } : {}),
  };
}

function contentOf(chunk: ChatChunk): string {
  return chunk.choices[0]?.delta.content ?? '';
}

async function streamChat(
  sdk: OpenAI,
  alias: DemoAlias,
  includeUsage: boolean,
): Promise<StreamedCall> {
  const requestId = demoRequestId('stream');
  const { data: stream, response } = await sdk.chat.completions
    .create(streamRequest(alias, includeUsage), { headers: { [REQUEST_ID_HEADER]: requestId } })
    .withResponse();
  const chunks: ChatChunk[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return {
    requestId,
    provider: response.headers.get(PROVIDER_HEADER),
    cost: response.headers.get(COST_HEADER),
    contentType: response.headers.get(CONTENT_TYPE_HEADER),
    chunks,
    text: chunks.map(contentOf).join(''),
  };
}

function finishReasonsOf(chunks: readonly ChatChunk[]): string[] {
  return chunks.flatMap((chunk) =>
    chunk.choices.flatMap((choice) =>
      choice.finish_reason === null ? [] : [choice.finish_reason],
    ),
  );
}

function ensureOneCompletion(call: StreamedCall, alias: DemoAlias): string {
  const [first] = call.chunks;
  if (first === undefined) {
    throw new DemoStepFailed('the stream ended without chunks');
  }
  const foreign = call.chunks.find(
    (chunk) =>
      chunk.id !== first.id || chunk.created !== first.created || chunk.model !== alias.model,
  );
  if (!first.id.startsWith(COMPLETION_ID_PREFIX) || foreign !== undefined) {
    throw new DemoStepFailed(`chunks of more than one completion: ${JSON.stringify(foreign)}`);
  }
  if (first.choices[0]?.delta.role !== ASSISTANT_ROLE) {
    throw new DemoStepFailed(`the first chunk has no assistant role: ${JSON.stringify(first)}`);
  }
  const finishReasons = finishReasonsOf(call.chunks);
  const [finishReason = ''] = finishReasons;
  if (finishReasons.length !== 1 || !FINISH_REASONS.includes(finishReason)) {
    throw new DemoStepFailed(`expected one finish_reason, got ${JSON.stringify(finishReasons)}`);
  }
  return `${String(call.chunks.length)} chunks of ${first.id} (same id, created=${String(first.created)} and model=${first.model} in all, role first, finish_reason=${finishReason})`;
}

function ensureStreamHeaders(call: StreamedCall): string {
  if (call.contentType?.startsWith(EVENT_STREAM_TYPE) !== true || call.provider !== MOCK_PROVIDER) {
    throw new DemoStepFailed(
      `unexpected stream headers: ${CONTENT_TYPE_HEADER}=${String(call.contentType)} ${PROVIDER_HEADER}=${String(call.provider)}`,
    );
  }
  if (call.cost !== null) {
    throw new DemoStepFailed(`a stream must not carry ${COST_HEADER}, got ${call.cost}`);
  }
  return `${CONTENT_TYPE_HEADER}=${call.contentType} ${PROVIDER_HEADER}=${call.provider}, no ${COST_HEADER}`;
}

function ensureNoUsage(call: StreamedCall): string {
  if (call.chunks.some((chunk) => 'usage' in chunk)) {
    throw new DemoStepFailed('a stream without include_usage must not carry usage');
  }
  return 'no chunk carries usage';
}

function usageChunkOf(call: StreamedCall): TokenUsage {
  const last = call.chunks.at(-1);
  if (last?.usage == null || last.choices.length > 0) {
    throw new DemoStepFailed(`the last chunk is not the usage chunk: ${JSON.stringify(last)}`);
  }
  if (call.chunks.slice(0, -1).some((chunk) => chunk.usage !== null)) {
    throw new DemoStepFailed('the chunks before the usage chunk must carry usage: null');
  }
  return { input: last.usage.prompt_tokens, output: last.usage.completion_tokens };
}

async function synchronousText(sdk: OpenAI, alias: DemoAlias): Promise<string> {
  const completion = await sdk.chat.completions.create({
    model: alias.name,
    messages: [...DEMO_MESSAGES],
  });
  return completion.choices[0]?.message.content ?? '';
}

function ensureSameText(call: StreamedCall, synchronous: string): string {
  if (call.text !== synchronous) {
    throw new DemoStepFailed(
      `the joined stream text ${JSON.stringify(call.text)} differs from the synchronous ${JSON.stringify(synchronous)}`,
    );
  }
  return `joined text = synchronous text (${String(call.text.length)} characters)`;
}

async function streamWithoutUsage(
  sdk: OpenAI,
  alias: DemoAlias,
): Promise<StepOutcome<StreamedCall>> {
  const call = await streamChat(sdk, alias, false);
  const details = [
    ensureOneCompletion(call, alias),
    ensureStreamHeaders(call),
    ensureNoUsage(call),
    ensureSameText(call, await synchronousText(sdk, alias)),
  ];
  return { value: call, detail: details.join('; ') };
}

async function streamWithUsage(
  sdk: OpenAI,
  alias: DemoAlias,
): Promise<StepOutcome<{ call: StreamedCall; usage: TokenUsage }>> {
  const call = await streamChat(sdk, alias, true);
  const usage = usageChunkOf(call);
  const details = [
    ensureOneCompletion(call, alias),
    `last chunk with choices: [] and usage ${String(usage.input)}+${String(usage.output)} tokens, usage: null before it`,
    `cost by hand ${costByHand(usage, alias.price)} USD (= ${String(usage.input)}×${alias.price.input} + ${String(usage.output)}×${alias.price.output} per 1M, half-even), checked against the log next`,
  ];
  return { value: { call, usage }, detail: details.join('; ') };
}

function logEntriesOf(text: string): LogEntry[] {
  return text.split('\n').flatMap((line) => {
    const start = line.indexOf('{');
    if (start < 0) {
      return [];
    }
    try {
      const parsed = logEntrySchema.safeParse(JSON.parse(line.slice(start)));
      return parsed.success ? [parsed.data] : [];
    } catch {
      return [];
    }
  });
}

async function waitForLogEntry(
  readLog: () => Promise<string>,
  matches: (entry: LogEntry) => boolean,
  description: string,
): Promise<LogEntry> {
  for (let attempt = 0; attempt < LOG_POLL_ATTEMPTS; attempt += 1) {
    const found = logEntriesOf(await readLog()).find(matches);
    if (found !== undefined) {
      return found;
    }
    await sleep(LOG_POLL_INTERVAL_MS);
  }
  throw new DemoStepFailed(`no log line ${description}`);
}

function gatewayLogReader(variable: string): () => Promise<string> {
  const path = process.env[variable] ?? '';
  return () => {
    if (path === '') {
      return Promise.reject(
        new LogUnavailable(`${variable} is not set (the file that receives this gateway's stdout)`),
      );
    }
    return readFile(path, 'utf8');
  };
}

async function mockLog(): Promise<string> {
  try {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [COMPOSE_SCRIPT, 'logs', '--no-log-prefix', '--since', MOCK_LOG_WINDOW, MOCK_SERVICE],
      { cwd: REPOSITORY_ROOT, maxBuffer: LOG_READ_MAX_BYTES },
    );
    return stdout;
  } catch (error) {
    throw new LogUnavailable(`docker compose logs ${MOCK_SERVICE} failed: ${errorName(error)}`);
  }
}

function gatewayLine(requestId: string, message: string): (entry: LogEntry) => boolean {
  return (entry) => entry.request_id === requestId && entry.msg === message;
}

async function streamCostInLog(
  readLog: () => Promise<string>,
  calls: readonly StreamedCall[],
  usage: TokenUsage,
  price: DollarPrice,
): Promise<StepOutcome<undefined>> {
  const expected = Number(microUsdCostByHand(usage, price));
  const found: string[] = [];
  for (const call of calls) {
    const entry = await waitForLogEntry(
      readLog,
      gatewayLine(call.requestId, COMPLETED_MESSAGE),
      `${COMPLETED_MESSAGE} for ${call.requestId}`,
    );
    const matches =
      entry.stream === true &&
      entry.cost_micro_usd === expected &&
      entry.prompt_tokens === usage.input &&
      entry.completion_tokens === usage.output;
    if (!matches) {
      throw new DemoStepFailed(`unexpected ${COMPLETED_MESSAGE} line: ${JSON.stringify(entry)}`);
    }
    found.push(
      `${call.requestId} stream=true cost_micro_usd=${String(entry.cost_micro_usd)} time_to_first_token_ms=${String(entry.time_to_first_token_ms)} duration_ms=${String(entry.duration_ms)}`,
    );
  }
  return {
    value: undefined,
    detail: `${found.join('; ')} (= ${String(expected)} µUSD by hand, with and without include_usage: the gateway always asks the provider for usage)`,
  };
}

async function interruptStream(
  sdk: OpenAI,
  alias: DemoAlias,
  abortAfterDeltas?: number,
): Promise<InterruptedStream> {
  const requestId = demoRequestId(abortAfterDeltas === undefined ? 'cut' : 'abort');
  const sdkCall = new AbortController();
  let deltas = 0;
  try {
    const stream = await sdk.chat.completions.create(streamRequest(alias, false), {
      headers: { [REQUEST_ID_HEADER]: requestId },
      signal: sdkCall.signal,
    });
    for await (const chunk of stream) {
      deltas += contentOf(chunk) === '' ? 0 : 1;
      if (deltas === abortAfterDeltas) {
        sdkCall.abort();
      }
    }
  } catch (error) {
    return { requestId, deltas, error };
  }
  return { requestId, deltas, error: undefined };
}

async function streamCutMidway(sdk: OpenAI): Promise<StepOutcome<InterruptedStream>> {
  const cut = await interruptStream(sdk, INTELIGENTE);
  if (
    !(cut.error instanceof APIError) ||
    cut.error.code !== PROVIDER_ERROR_CODE ||
    cut.deltas === 0
  ) {
    throw new DemoStepFailed(
      `expected deltas and then an APIError ${PROVIDER_ERROR_CODE}, got ${String(cut.deltas)} deltas and ${errorName(cut.error)}`,
    );
  }
  return {
    value: cut,
    detail: `${String(cut.deltas)} deltas, then ${cut.error.constructor.name} during the iteration: type=${String(cut.error.type)} code=${cut.error.code} message=${JSON.stringify(cut.error.message)} (no [DONE], no other completion mixed in)`,
  };
}

async function streamAbortedByTheClient(sdk: OpenAI): Promise<StepOutcome<InterruptedStream>> {
  const aborted = await interruptStream(sdk, INTELIGENTE, ABORT_AFTER_DELTAS);
  const stoppedCleanly = aborted.error === undefined || aborted.error instanceof APIUserAbortError;
  if (aborted.deltas !== ABORT_AFTER_DELTAS || !stoppedCleanly) {
    throw new DemoStepFailed(
      `expected to stop after ${String(ABORT_AFTER_DELTAS)} deltas, got ${String(aborted.deltas)} and ${errorName(aborted.error)}`,
    );
  }
  const ending = aborted.error === undefined ? 'the iteration ended' : 'APIUserAbortError';
  return {
    value: aborted,
    detail: `AbortController.abort() after ${String(aborted.deltas)} deltas, ${ending} (request ${aborted.requestId})`,
  };
}

async function mockSawTheClientLeave(aborted: InterruptedStream): Promise<StepOutcome<undefined>> {
  const entry = await waitForLogEntry(
    mockLog,
    (line) =>
      line.client_request_id === aborted.requestId && line.msg === MOCK_CLIENT_CLOSED_MESSAGE,
    `"${MOCK_CLIENT_CLOSED_MESSAGE}" for ${aborted.requestId}`,
  );
  return {
    value: undefined,
    detail: `mock: "${entry.msg}" client_request_id=${String(entry.client_request_id)} chunks_sent=${String(entry.chunks_sent)}`,
  };
}

async function slowGatewayLoggedTheEnds(
  cut: InterruptedStream,
  aborted: InterruptedStream,
): Promise<StepOutcome<undefined>> {
  const readLog = gatewayLogReader(SLOW_GATEWAY_LOG_FILE_VARIABLE);
  const failed = await waitForLogEntry(
    readLog,
    gatewayLine(cut.requestId, STREAM_FAILED_MESSAGE),
    `${STREAM_FAILED_MESSAGE} for ${cut.requestId}`,
  );
  const cancelled = await waitForLogEntry(
    readLog,
    gatewayLine(aborted.requestId, CANCELLED_MESSAGE),
    `${CANCELLED_MESSAGE} for ${aborted.requestId}`,
  );
  return {
    value: undefined,
    detail: `"${failed.msg}" failure_kind=${String(failed.failure_kind)} delivered_chunks=${String(failed.delivered_chunks)}; "${cancelled.msg}" (info) operation=${String(cancelled.operation)} delivered_chunks=${String(cancelled.delivered_chunks)}`,
  };
}

async function completeChatWithUnknownModel(sdk: OpenAI): Promise<StepOutcome<undefined>> {
  try {
    await sdk.chat.completions.create({ model: NOT_AN_ALIAS, messages: [...DEMO_MESSAGES] });
  } catch (error) {
    if (!(error instanceof NotFoundError)) {
      throw error;
    }
    const detail = `${error.constructor.name} status=${String(error.status)} param=${String(error.param)} code=${String(error.code)}`;
    if (error.code !== MODEL_NOT_FOUND_CODE || error.param !== MODEL_PARAM) {
      throw new DemoStepFailed(`expected 404 ${MODEL_NOT_FOUND_CODE}, got ${detail}`);
    }
    return { value: undefined, detail };
  }
  throw new DemoStepFailed(`expected NotFoundError, ${NOT_AN_ALIAS} was accepted without an alias`);
}

async function completeChatRefused(sdk: OpenAI): Promise<StepOutcome<undefined>> {
  try {
    await sdk.chat.completions.create({
      model: RAPIDO.name,
      messages: [...DEMO_MESSAGES],
      temperature: OUT_OF_RANGE_TEMPERATURE,
    });
  } catch (error) {
    if (!(error instanceof BadRequestError)) {
      throw error;
    }
    const detail = `${error.constructor.name} status=${String(error.status)} param=${String(error.param)} code=${String(error.code)} message=${JSON.stringify(error.message)}`;
    if (error.param !== OUT_OF_RANGE_PARAM) {
      throw new DemoStepFailed(`expected 400 with param ${OUT_OF_RANGE_PARAM}, got ${detail}`);
    }
    return { value: undefined, detail };
  }
  throw new DemoStepFailed(
    `expected BadRequestError, temperature ${String(OUT_OF_RANGE_TEMPERATURE)} was accepted`,
  );
}

function isApiError(error: unknown): error is APIError {
  return error instanceof APIError;
}

async function listModelsRefused(sdk: OpenAI): Promise<StepOutcome<undefined>> {
  try {
    await sdk.models.list();
  } catch (error) {
    if (!isApiError(error)) {
      throw error;
    }
    const detail = `${error.constructor.name} status=${String(error.status)} code=${String(error.code)}`;
    if (error.status !== HTTP_UNAUTHORIZED || error.code !== INVALID_API_KEY_CODE) {
      throw new DemoStepFailed(`expected 401 ${INVALID_API_KEY_CODE}, got ${detail}`);
    }
    return { value: undefined, detail };
  }
  throw new DemoStepFailed('expected AuthenticationError, the revoked key still lists models');
}

function errorName(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

async function step<TValue>(
  name: string,
  action: () => Promise<StepOutcome<TValue>>,
): Promise<TValue> {
  try {
    const { value, detail } = await action();
    process.stdout.write(`PASS  ${name}: ${detail}\n`);
    return value;
  } catch (error) {
    process.stdout.write(`FAIL  ${name}: ${errorName(error)}\n`);
    throw new DemoAborted(name);
  }
}

async function logStep(name: string, action: () => Promise<StepOutcome<undefined>>): Promise<void> {
  try {
    const { detail } = await action();
    process.stdout.write(`PASS  ${name}: ${detail}\n`);
  } catch (error) {
    if (error instanceof LogUnavailable) {
      process.stdout.write(`SKIP  ${name}: ${error.message}\n`);
      return;
    }
    process.stdout.write(`FAIL  ${name}: ${errorName(error)}\n`);
    throw new DemoAborted(name);
  }
}

async function streamThroughTheGateway(sdk: OpenAI): Promise<void> {
  const withoutUsage = await step(
    `SDK stream with ${INTELIGENTE.name}, without include_usage`,
    () => streamWithoutUsage(sdk, INTELIGENTE),
  );
  const withUsage = await step(`SDK stream with ${INTELIGENTE.name}, with include_usage`, () =>
    streamWithUsage(sdk, INTELIGENTE),
  );
  await logStep('the gateway log prices both streams at their end', () =>
    streamCostInLog(
      gatewayLogReader(GATEWAY_LOG_FILE_VARIABLE),
      [withoutUsage, withUsage.call],
      withUsage.usage,
      INTELIGENTE.price,
    ),
  );
}

async function streamThroughTheSlowGateway(slowGatewayUrl: string, apiKey: string): Promise<void> {
  process.stdout.write(
    `Slow gateway (MOCK_PROVIDER_BASE_URL in a cutting scenario) -> ${slowGatewayUrl}\n`,
  );
  const slowSdk = sdkWith(slowGatewayUrl, apiKey);
  const cut = await step('SDK stream cut by the provider midway', () => streamCutMidway(slowSdk));
  const aborted = await step('SDK aborts a stream with AbortController', () =>
    streamAbortedByTheClient(slowSdk),
  );
  await logStep('the mock log shows the gateway closed the connection before the end', () =>
    mockSawTheClientLeave(aborted),
  );
  await logStep('the slow gateway log tells the failure from the cancellation', () =>
    slowGatewayLoggedTheEnds(cut, aborted),
  );
}

function skipSlowGateway(): void {
  process.stdout.write(
    `SKIP  stream cut midway and cancellation: no second gateway URL (start one on another PORT with MOCK_PROVIDER_BASE_URL=${SLOW_SCENARIO_URL} and pass its URL as the second argument)\n`,
  );
}

async function catalogAlias(admin: AdminClient, alias: DemoAlias): Promise<void> {
  await step(`admin puts alias ${alias.name} -> ${alias.provider}/${alias.model}`, () =>
    admin.putAlias(alias),
  );
  await step(`admin prices ${alias.provider}/${alias.model}`, async () => {
    const price = await admin.registerPrice(alias, alias.price);
    return {
      value: undefined,
      detail: `201 input=${price.input_usd_per_1m} output=${price.output_usd_per_1m} USD per 1M tokens, valid_from=${price.valid_from}`,
    };
  });
}

async function changePriceKeepingThePast(
  admin: AdminClient,
  sdk: OpenAI,
  earlierCall: ServedCall,
): Promise<void> {
  const newPrice = await step(`admin registers a new price for ${RAPIDO.model}`, async () => {
    const price = await admin.registerPrice(RAPIDO, RAPIDO_NEW_PRICE);
    return {
      value: price,
      detail: `201 input=${price.input_usd_per_1m} output=${price.output_usd_per_1m}, valid_from=${price.valid_from}`,
    };
  });
  await step(`SDK chat with ${RAPIDO.name} after the new price`, () =>
    chatAtPrice(sdk, RAPIDO, RAPIDO_NEW_PRICE),
  );
  await step('the earlier call, recalculated for its instant, keeps its cost', async () => {
    const history = await admin.priceHistory(RAPIDO);
    const earlierPeriod = history.find((price) => price.valid_until === newPrice.valid_from);
    if (earlierPeriod === undefined) {
      throw new DemoStepFailed(`no period ends at ${newPrice.valid_from}`);
    }
    const recalculated = costByHand(earlierCall.usage, priceOf(earlierPeriod));
    if (recalculated !== earlierCall.cost) {
      throw new DemoStepFailed(
        `recalculated ${recalculated} differs from the earlier header ${String(earlierCall.cost)}`,
      );
    }
    return {
      value: undefined,
      detail: `the earlier call was served in [${earlierPeriod.valid_from}, ${String(earlierPeriod.valid_until)}) at input=${earlierPeriod.input_usd_per_1m} output=${earlierPeriod.output_usd_per_1m}: ${recalculated} = its header ${earlierCall.cost} (${String(history.length)} prices in the history)`,
    };
  });
}

async function tryOpenAi(admin: AdminClient, sdk: OpenAI): Promise<void> {
  if ((process.env[OPENAI_API_KEY_VARIABLE] ?? '') === '') {
    process.stdout.write(
      `SKIP  alias on the real OpenAI: ${OPENAI_API_KEY_VARIABLE} is not set (optional, never in tests)\n`,
    );
    return;
  }
  const providers = await admin.listProviders();
  const openAi = providers.data.find((provider) => provider.slug === OPENAI_PROVIDER);
  if (openAi?.configured !== true) {
    process.stdout.write(
      `SKIP  alias on the real OpenAI: the gateway has no ${OPENAI_API_KEY_VARIABLE} (set it in its environment too)\n`,
    );
    return;
  }
  await catalogAlias(admin, OPENAI_MINI);
  await step(`SDK chat with ${OPENAI_MINI.name} on the real OpenAI`, () =>
    chatAtPrice(sdk, OPENAI_MINI, OPENAI_MINI.price),
  );
}

async function runDemo(
  gatewayUrl: string,
  slowGatewayUrl: string | undefined,
  adminKey: string,
): Promise<void> {
  const admin = new AdminClient(gatewayUrl, adminKey);
  process.stdout.write(`Portunus gateway -> ${gatewayUrl}\n`);

  const tenant = await step('admin creates a tenant', async () => {
    const created = await admin.createTenant(`${TENANT_NAME_PREFIX}${randomUUID()}`);
    return { value: created, detail: `201 id=${created.id} name=${created.name}` };
  });
  const issued = await step('admin issues an api key', async () => {
    const key = await admin.issueKey(tenant.id);
    return {
      value: key,
      detail: `201 id=${key.id} key_prefix=${key.key_prefix} (the full key is shown only once and not printed)`,
    };
  });
  await step('admin lists the providers', async () => {
    const providers = await admin.listProviders();
    const listed = providers.data.map(
      (provider) => `${provider.slug}(configured=${String(provider.configured)})`,
    );
    return { value: undefined, detail: listed.join(' ') };
  });
  for (const alias of [RAPIDO, INTELIGENTE, VETORES]) {
    await catalogAlias(admin, alias);
  }

  const sdk = sdkWith(gatewayUrl, issued.key);
  await step('SDK models.list() with the key', () => listModels(sdk));
  const rapidoCall = await step(`SDK chat with ${RAPIDO.name}`, () =>
    chatAtPrice(sdk, RAPIDO, RAPIDO.price),
  );
  await step(`SDK chat with ${INTELIGENTE.name}`, () =>
    chatAtPrice(sdk, INTELIGENTE, INTELIGENTE.price),
  );
  await changePriceKeepingThePast(admin, sdk, rapidoCall);
  await step(`SDK embeddings with ${VETORES.name}`, () => createEmbeddings(sdk));
  await step(`SDK chat with model ${NOT_AN_ALIAS}, which is not an alias`, () =>
    completeChatWithUnknownModel(sdk),
  );
  await step(`SDK chat with temperature ${String(OUT_OF_RANGE_TEMPERATURE)}`, () =>
    completeChatRefused(sdk),
  );
  await tryOpenAi(admin, sdk);
  await streamThroughTheGateway(sdk);
  if (slowGatewayUrl === undefined) {
    skipSlowGateway();
  } else {
    await streamThroughTheSlowGateway(slowGatewayUrl, issued.key);
  }
  await step('admin revokes the key', async () => {
    await admin.revokeKey(tenant.id, issued.id);
    return { value: undefined, detail: '204' };
  });
  await step('SDK models.list() with the revoked key', () => listModelsRefused(sdk));
  process.stdout.write(
    'ready: rapido and inteligente served by different models with the right cost, a new price changed the next cost and kept the earlier one, embeddings priced, models listed, streams consumed by the SDK and priced at their end, a stream cut midway ends in a clean error and an aborted one closes the provider connection\n',
  );
}

function adminKeyFromEnvironment(): string {
  const adminKey = process.env[ADMIN_API_KEY_VARIABLE];
  if (adminKey === undefined || adminKey === '') {
    throw new DemoStepFailed(
      `${ADMIN_API_KEY_VARIABLE} is not set: export it or add it to apps/gateway/.env`,
    );
  }
  return adminKey;
}

function reportAbort(error: unknown): void {
  if (!(error instanceof DemoAborted)) {
    process.stderr.write(`demo aborted: ${errorName(error)}\n`);
  }
  process.exitCode = EXIT_FAILURE;
}

Promise.resolve()
  .then(() =>
    runDemo(process.argv[2] ?? DEFAULT_GATEWAY_URL, process.argv[3], adminKeyFromEnvironment()),
  )
  .catch(reportAbort);
