# Portunus Gateway

Gateway compatível com a API da OpenAI que fica entre as aplicações e os provedores de LLM, concentrando num único ponto o controle de custo, cache, limites, resiliência, observabilidade e avaliação de qualidade. É um projeto de aprendizado: o objetivo é construir, passo a passo e com cada decisão registrada, o tipo de sistema que um dev pleno encontra em produção. O porquê está em [CONTEXT.md](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/CONTEXT.md), o como em [ARQUITETURA.md](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/ARQUITETURA.md) e o andamento em [ROADMAP.md](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/ROADMAP.md), todos no repo [portunus-gateway-setup](https://github.com/GuiMarobo/portunus-gateway-setup), que guarda a documentação de apoio, as specs e as instruções do agente.

> **Estado atual (E5 concluído):** monorepo, ferramental de qualidade, CI, o **provedor mock** ([apps/mock-provider](./apps/mock-provider/README.md)), que imita a API da OpenAI com respostas determinísticas e falhas sob demanda, e um gateway com **tenants, chaves de API e autenticação** (E2), **`POST /v1/chat/completions`** (E3) e, desde o E4, **aliases, preços e custo**: o app pede `model: "rapido"` ou `"inteligente"`, o gateway resolve o alias para um provedor e um modelo cadastrados pela API de admin, responde com o modelo real no corpo e com `x-gateway-provider` e `x-gateway-cost-usd` nos headers, calculando o custo com o preço vigente no instante da chamada. Também atende **`POST /v1/embeddings`** pela mesma esteira, e `GET /v1/models` lista os aliases. Desde o E5, o chat também responde em **streaming (SSE)** como a OpenAI, com `include_usage`, custo calculado no fim (no log), erro limpo quando o provedor falha no meio e cancelamento da chamada ao provedor quando o cliente desiste. Os provedores são o mock e, opcionalmente, a OpenAI de verdade (nunca em teste).

## Pré-requisitos

- **Node 22** (versão exata em [.nvmrc](./.nvmrc)). Com outra versão, `pnpm install` falha de propósito (`engineStrict`). Com nvm: `nvm install && nvm use`.
- **pnpm** na versão de `packageManager` do [package.json](./package.json), ativado pelo Corepack: `corepack enable`.
- **Docker** com Compose v2, para a infra local e para `pnpm test:int` (Testcontainers).

## Como rodar

```bash
pnpm install --frozen-lockfile

pnpm typecheck
pnpm lint
pnpm test        # unitários, sem Docker
pnpm test:int    # integração, exige Docker (constrói a imagem do mock uma vez por execução)

pnpm compose --profile core up -d --wait
cp apps/gateway/.env.example apps/gateway/.env
pnpm db:migrate  # cria as tabelas; o gateway nunca migra sozinho na subida
pnpm dev
```

Em outro terminal:

```bash
curl -i localhost:3000/health
# HTTP/1.1 200 OK
# x-request-id: <uuid>
# {"status":"ok"}
```

O terminal do `pnpm dev` mostra uma linha JSON `request completed` com o mesmo `request_id` devolvido no header. Envie `-H "x-request-id: meu-id"` para ver o id ecoado.

O perfil `core` também sobe o provedor mock na porta 3001. Para vê-lo falar com o SDK oficial da OpenAI, incluindo cada falha simulada (`429`, `500`, `503`, timeout e stream cortado):

```bash
curl -s localhost:3001/health
pnpm --filter @portunus/mock-provider demo
```

Como forçar falhas por requisição (header `x-mock-scenario`, prefixo de caminho ou ambiente) está no [README do mock](./apps/mock-provider/README.md).

- **Porta ocupada:** se 5432, 6379 ou 3001 já estiverem em uso, suba o Compose com `POSTGRES_HOST_PORT=55432`, `REDIS_HOST_PORT=56379` ou `MOCK_HOST_PORT=3101` (e passe a URL à demo: `pnpm --filter @portunus/mock-provider demo http://localhost:3101/v1`).
- **Encerrar:** `Ctrl+C` no `pnpm dev` dispara o graceful shutdown; `pnpm compose --profile core down` derruba a infra (`-v` apaga os volumes).

### Vários checkouts ao mesmo tempo

`pnpm compose` é o `docker compose -f infra/docker-compose.yml` com dois arquivos de ambiente: o [infra/.env](./infra/.env) (versões das imagens, versionado) e, se existir, o `infra/.env.local` (ignorado pelo git). Para rodar dois checkouts (worktrees) do repo ao mesmo tempo sem que um derrube ou reconstrua a infra do outro, dê a cada um o seu `infra/.env.local`:

```bash
COMPOSE_PROJECT_NAME=portunus-outro # containers, volumes, rede e imagem do mock próprios
POSTGRES_HOST_PORT=5442
REDIS_HOST_PORT=6389
MOCK_HOST_PORT=3011
GATEWAY_PORT=3010 # lido pelo k6 do load:overhead
```

Ajuste as mesmas portas no `apps/gateway/.env` (`PORT`, `DATABASE_URL`, `REDIS_URL` e `MOCK_PROVIDER_BASE_URL`). Sem o arquivo, nada muda: projeto `portunus` e portas padrão. O `docker compose` direto, sem o `pnpm compose`, ignora o `infra/.env.local`.

## Configuração do gateway

O gateway lê `apps/gateway/.env` (modelo em [apps/gateway/.env.example](./apps/gateway/.env.example)) e valida tudo com Zod na subida: com configuração inválida, ele não sobe, e a mensagem de erro não ecoa o valor recebido. Variáveis que entraram no E2:

| Variável                             | Padrão          | Para que serve                                                                                                                                                                                                                              |
| ------------------------------------ | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                       | obrigatória     | URL do Postgres (`postgres://` ou `postgresql://`)                                                                                                                                                                                          |
| `DATABASE_POOL_MAX`                  | `10` (máx. 100) | Tamanho máximo do pool de conexões                                                                                                                                                                                                          |
| `REDIS_URL`                          | obrigatória     | URL do Redis (`redis://` ou `rediss://`)                                                                                                                                                                                                    |
| `ADMIN_API_KEY`                      | obrigatória     | Credencial das rotas `/admin`: no mínimo 32 caracteres, sem espaços e sem o prefixo `ptn_` das chaves de tenant                                                                                                                             |
| `AUTH_CACHE_TTL_SECONDS`             | `60` (1 a 3600) | Por quanto tempo uma chave válida fica no cache do Redis. Também é o pior caso da corrida entre revogação e cache ([ADR 013](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/docs/adr/013-formato-e-hash-da-chave-de-api.md)) |
| `AUTH_NEGATIVE_CACHE_TTL_SECONDS`    | `10` (1 a 60)   | Por quanto tempo uma chave inexistente fica lembrada                                                                                                                                                                                        |
| `API_KEY_LAST_USED_THROTTLE_SECONDS` | `60` (1 a 3600) | Janela mínima entre duas gravações do "último uso" de uma chave                                                                                                                                                                             |

Variáveis dos provedores (entraram no E3; no E4 cada provedor ganhou a sua URL e a sua chave). Cada provedor é opcional, mas o gateway não sobe sem nenhum configurado; uma variável opcional vazia (`OPENAI_API_KEY=`) conta como ausente:

| Variável                          | Padrão                      | Para que serve                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MOCK_PROVIDER_BASE_URL`          | opcional, junto com a chave | Raiz `/v1` do provedor `mock`, `http://` ou `https://`, sem barra final. O mock local é `http://localhost:3001/v1`; um cenário fixo do mock vai no caminho (`http://localhost:3001/scenarios/error=500/v1`)                                                                                                                                    |
| `MOCK_PROVIDER_API_KEY`           | opcional, junto com a URL   | Chave enviada ao mock em `Authorization: Bearer`, sem espaços. Nunca é ecoada no erro de configuração e é redigida no log. O mock aceita qualquer valor                                                                                                                                                                                        |
| `OPENAI_API_KEY`                  | opcional                    | Chave da OpenAI; sem ela, o provedor `openai` não fica configurado nesta instância. Nunca é ecoada no erro de configuração e é redigida no log. Nenhum teste nem a carga a usam                                                                                                                                                                |
| `OPENAI_BASE_URL`                 | `https://api.openai.com/v1` | Raiz `/v1` da OpenAI, só usada quando há `OPENAI_API_KEY`. Os testes a apontam para o mock                                                                                                                                                                                                                                                     |
| `PROVIDER_TIMEOUT_MS`             | `30000` (100 a 300000)      | Tempo máximo de uma chamada ao provedor, da conexão ao fim do corpo; no stream, até o primeiro evento ([ADR 015](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/docs/adr/015-limites-e-erros-do-provedor.md))                                                                                                                   |
| `PROVIDER_STREAM_IDLE_TIMEOUT_MS` | `30000` (100 a 300000)      | No stream, intervalo máximo entre dois eventos SSE do provedor; estourou → evento de erro `provider_timeout` e a conexão com o provedor é fechada ([ADR 015](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/docs/adr/015-limites-e-erros-do-provedor.md))                                                                       |
| `CHAT_BODY_LIMIT_BYTES`           | `1048576` (1024 a 16777216) | Maior corpo de requisição aceito, em bytes (não em caracteres: acento e emoji ocupam mais de 1 byte em UTF-8). Vale para o servidor inteiro; acima dele a resposta é `413` no formato da OpenAI, antes do parse do JSON ([ADR 015](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/docs/adr/015-limites-e-erros-do-provedor.md)) |

O limite de corpo é checado pelo Fastify ao ler o corpo, antes do guard de autenticação do Nest. Por isso um corpo grande demais recebe `413` mesmo sem chave (e não `401`): um anônimo consegue fazer o gateway ler até `CHAT_BODY_LIMIT_BYTES` antes de ser recusado. Com `content-length` acima do limite, a recusa é imediata, sem ler o corpo; sem `content-length` (_chunked_), o Fastify conta os bytes e corta ao passar do limite.

O `PROVIDER_TIMEOUT_MS` padrão (30 s) é maior que o `SHUTDOWN_TIMEOUT_MS` (8 s): uma inferência em andamento durante o desligamento pode ser cortada. A política de dreno de inferências fica para o E7/E16.

### Cache do catálogo (aliases e preços)

| Variável                    | Padrão         | Para que serve                                                                                              |
| --------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------- |
| `CATALOG_CACHE_TTL_SECONDS` | `30` (1 a 300) | Por quanto tempo cada instância guarda em memória os alvos de um alias e o histórico de preços de um modelo |

A inferência não consulta o Postgres a cada requisição para resolver o alias e o preço: cada instância guarda o resultado em memória por até `CATALOG_CACHE_TTL_SECONDS`, inclusive a **ausência** (um `model` que não é alias fica lembrado como inexistente). Do preço, o cache guarda o histórico inteiro do modelo, e o preço vigente continua escolhido pelo instante de cada requisição; por isso um preço agendado começa a valer no instante exato, mesmo com o histórico em cache.

- **Na própria instância**, as escritas de admin (criar, trocar alvos e apagar alias; cadastrar preço) apagam a entrada logo depois de gravar no banco, e a próxima chamada já enxerga a mudança.
- **Entre instâncias**, não há aviso: as outras continuam com o valor antigo até a entrada expirar. Com várias réplicas, uma mudança de alias ou de preço pode levar até `CATALOG_CACHE_TTL_SECONDS` para valer em todas. Um preço agendado não sofre esse atraso, desde que tenha sido cadastrado com pelo menos um TTL de antecedência.
- Cada cache guarda no máximo 10.000 entradas e, ao encher, descarta a menos usada recentemente, para que uma enxurrada de `model` inválidos não faça a memória crescer sem limite.
- Sem a entrada no cache e com o Postgres fora do ar, a inferência responde `503` (`service_unavailable`); a falha não fica guardada.

Se a porta 5432 do host já estiver ocupada e o Compose subir com `POSTGRES_HOST_PORT=55432`, ajuste a porta no `DATABASE_URL` do `.env`. O `pnpm db:migrate` usa o `DATABASE_URL` do ambiente ou, na falta dele, o de `apps/gateway/.env`.

## Chat completions: `POST /v1/chat/completions`

A rota segue o contrato de `chat.completions` da OpenAI ([ADR 014](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/docs/adr/014-contrato-de-chat-completions.md)), autenticada pela mesma chave de tenant de `GET /v1/models`:

```ts
import OpenAI from 'openai';

const client = new OpenAI({
  baseURL: 'http://localhost:3000/v1',
  apiKey: '<chave ptn_ do tenant>',
});
const { data: completion, response } = await client.chat.completions
  .create({ model: 'rapido', messages: [{ role: 'user', content: 'Olá!' }] })
  .withResponse();
response.headers.get('x-gateway-provider'); // "mock"
response.headers.get('x-gateway-cost-usd'); // "0.000013", só quando o modelo tem preço vigente
```

- **Campos aceitos:** `model`, `messages` (cada item com `role` `system`, `developer`, `user` ou `assistant`, `content` texto e `name` opcional), `stream` (`true` responde em SSE, ver "Streaming"), `stream_options` (só com `stream: true`; aceita apenas `include_usage`), `temperature` (0 a 2), `top_p` (0 a 1), `max_tokens` (inteiro positivo), `stop` (texto ou lista de 1 a 4), `presence_penalty` e `frequency_penalty` (-2 a 2) e `user`; `max_completion_tokens` é sinônimo de `max_tokens` (os dois juntos → `400` em `max_tokens`), e um opcional `null` vale como ausente. O `model` precisa ser um **alias** cadastrado (ver "Aliases, preços e custo"); o corpo da resposta traz em `model` o modelo real que atendeu. O `id` (`chatcmpl-…`) e o `created` são gerados pelo gateway.
- **Alias desconhecido:** `404` `invalid_request_error` com `code: "model_not_found"` e `param: "model"` (o SDK lança `NotFoundError`). Um nome real de modelo, como `gpt-4o-mini`, só funciona se existir um alias com esse nome.
- **Contrato fechado:** um campo fora da lista recebe `400` com `code: "unknown_parameter"` e `param` com o nome do campo (`tools`, `n`, `temprature`). Um campo inválido recebe `400` com `param` no caminho dele (`messages.0.content`, `temperature`). A chamada sem chave recebe `401` antes de qualquer validação do corpo.
- **Streaming:** com `stream: true`, a resposta é SSE no formato da OpenAI (`chat.completion.chunk`, terminada por `data: [DONE]`), com o mesmo `id`, `created` e `model` real em todos os chunks. Os headers trazem `x-request-id` e `x-gateway-provider`, mas não `x-gateway-cost-usd`: o custo só é conhecido no fim, quando os headers já saíram. Uma falha antes do primeiro pedaço responde em JSON, com o mesmo status do modo síncrono. Uma falha do provedor depois do primeiro pedaço encerra o stream com um evento `data: {"error": {...}}` (`type` `api_error`, `code` `provider_error` ou `provider_timeout`, a mesma mensagem genérica do modo síncrono), sem `[DONE]`; o SDK oficial lança `APIError` durante a iteração.
- **`include_usage`:** com `stream_options: { include_usage: true }`, os chunks com escolha trazem `usage: null` e, antes do `[DONE]`, sai um chunk com `choices: []` e o `usage` (`prompt_tokens`, `completion_tokens`, `total_tokens`), como na OpenAI; sem ele, nenhum chunk traz `usage`. O gateway pede `usage` ao provedor de qualquer jeito, para calcular o custo. `stream_options` sem `stream: true` recebe `400` `invalid_value` com `param: "stream_options"`. **Atenção:** quando o provedor não envia `usage` mesmo com `include_usage: true`, o gateway omite o chunk de usage e emite um `warn` `stream usage missing` — comportamento intencional e diferente da OpenAI real, que sempre inclui o chunk.
- **Timeouts do stream:** `PROVIDER_TIMEOUT_MS` vale até o primeiro evento do provedor (estourou → `504` em JSON), e `PROVIDER_STREAM_IDLE_TIMEOUT_MS` entre dois eventos (estourou → evento de erro `provider_timeout`). Não há teto de tempo total.
- **Cancelamento:** se o cliente desconecta antes do fim (no stream, no chat síncrono e em embeddings), a chamada ao provedor é abortada e o log registra `info` `inference cancelled`, sem `error`. O gateway só lê o próximo pedaço do provedor depois que o cliente aceitou o anterior (backpressure), então um cliente lento não acumula memória no gateway; o header `x-accel-buffering: no` evita que um nginx na frente junte os pedaços. Num desligamento (`SIGTERM`), um stream que passa de `SHUTDOWN_TIMEOUT_MS` é cortado sem evento de erro. **Deploy com proxy:** proxies que fazem gzip devem excluir `text/event-stream` da compressão (ex.: `gzip_types` no Nginx), porque `x-accel-buffering: no` evita o buffer do proxy mas não a compressão — gzip agrupa os eventos SSE em blocos maiores antes de entregar, quebrando a entrega em tempo real.
- **Falhas do provedor** ([ADR 015](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/docs/adr/015-limites-e-erros-do-provedor.md)): timeout → `504` `provider_timeout`; erro de rede, qualquer status `>= 400` do provedor ou resposta fora do formato → `502` `provider_error`. A mensagem é sempre genérica, o corpo do provedor nunca chega ao cliente, e o gateway não faz retry (o SDK faz, por padrão, 2 retries em `5xx`).
- **Logs:** uma linha `inference completed` por chamada (`request_id`, `tenant_id`, `operation`, `alias`, `provider`, `model` real, `cost_micro_usd` ou `null`, `status`, `duration_ms`, tokens e `provider_request_id`, o id que o provedor deu à chamada) uma `warn` `provider call failed` por falha do provedor (`failure_kind`, `provider_status`, `provider_error_code`) e, no stream, uma `error` `inference stream failed` quando o provedor falha depois do primeiro pedaço (`failure_kind`, `duration_ms`, `delivered_chunks` e `provider_request_id`), no lugar da `inference completed`. No stream, a `inference completed` sai no fim, com `stream: true` e `time_to_first_token_ms`; se o provedor não mandou `usage`, ela traz tokens e custo `null`, depois de um `warn` `stream usage missing`. Um cancelamento gera `info` `inference cancelled` (`operation`, `alias`, `duration_ms` e, no stream, `delivered_chunks`). Nenhum log contém o prompt nem a resposta.

```bash
curl -s localhost:3000/v1/chat/completions -H 'authorization: Bearer <key>' -H 'content-type: application/json' \
  -d '{"model":"rapido","messages":[{"role":"user","content":"Olá!"}]}'
# {"id":"chatcmpl-…","object":"chat.completion","created":…,"model":"mock-small","choices":[{"index":0,"message":{"role":"assistant","content":"…"},"finish_reason":"stop"}],"usage":{…}}

curl -s localhost:3000/v1/chat/completions -H 'authorization: Bearer <key>' -H 'content-type: application/json' \
  -d '{"model":"rapido","messages":[{"role":"user","content":"Olá!"}],"tools":[]}'
# {"error":{"message":"Unrecognized request argument supplied: tools","type":"invalid_request_error","param":"tools","code":"unknown_parameter"}}

curl -N localhost:3000/v1/chat/completions -H 'authorization: Bearer <key>' -H 'content-type: application/json' \
  -d '{"model":"rapido","stream":true,"stream_options":{"include_usage":true},"messages":[{"role":"user","content":"Olá!"}]}'
# data: {"id":"chatcmpl-…","object":"chat.completion.chunk",…,"choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}],"usage":null}
# data: {…"choices":[{"index":0,"delta":{"content":"…"},"finish_reason":null}],"usage":null}
# data: {…"choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":null}
# data: {…"choices":[],"usage":{"prompt_tokens":…,"completion_tokens":…,"total_tokens":…}}
# data: [DONE]
```

```ts
const stream = await client.chat.completions.create({ model: 'rapido', messages, stream: true });
for await (const chunk of stream) {
  process.stdout.write(chunk.choices[0]?.delta.content ?? '');
}
```

Para ver o `502`, suba o gateway com `MOCK_PROVIDER_BASE_URL=http://localhost:3001/scenarios/error=500/v1`; para o `504`, com `.../scenarios/error=timeout/v1` e um `PROVIDER_TIMEOUT_MS` baixo.

## Aliases, preços e custo

O catálogo é global (não é por tenant) e se administra com o `ADMIN_API_KEY` ([ADR 017](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/docs/adr/017-dinheiro-e-precos-com-vigencia.md) e [ADR 018](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/docs/adr/018-aliases-roteamento-e-provedores.md)):

- **Provedores:** `mock` e `openai`, criados por migration. `GET /admin/providers` diz quais estão configurados nesta instância (pelas variáveis de ambiente acima).
- **Aliases:** nome em minúsculas, dígitos, `-`, `_` e `.` (até 64 caracteres), com uma lista ordenada de alvos (provedor + modelo); neste épico só o primeiro alvo é usado. `POST /admin/aliases` (`409` se o nome existe, `400` apontando o alvo se o provedor não existe ou não está configurado), `GET /admin/aliases`, `GET /admin/aliases/:name`, `PUT /admin/aliases/:name/targets` (troca a lista inteira numa transação) e `DELETE /admin/aliases/:name`.
- **Preços:** dólares por 1 milhão de tokens, **como texto decimal** (`"0.15"`, até 6 casas, sem sinal nem notação científica), guardados em micro-USD inteiros. `POST /admin/prices` cadastra um preço que vale a partir de `valid_from` (padrão: agora; no passado → `400`; mesmo início → `409`); `GET /admin/prices?provider=&model=` lista o histórico com `valid_until` derivado do início do seguinte. Não há rota para editar nem apagar preço: um preço errado se corrige com um preço novo.
- **Custo:** `(tokens de entrada × preço de entrada + tokens de saída × preço de saída) ÷ 1.000.000`, uma divisão só, arredondada para micro-USD por _half-even_, com o preço vigente no instante em que o gateway aceitou a requisição. Mudar um preço nunca altera o custo de uma chamada anterior. Sem preço vigente (ou com a leitura do preço falhando), a resposta sai sem `x-gateway-cost-usd` e o log registra um `warn`. Uma chamada que custa menos de meio micro-USD custa `0.000000`.

```bash
ADMIN="authorization: Bearer $(grep ^ADMIN_API_KEY apps/gateway/.env | cut -d= -f2)"
curl -s -X POST localhost:3000/admin/aliases -H "$ADMIN" -H 'content-type: application/json' \
  -d '{"name":"rapido","targets":[{"provider":"mock","model":"mock-small"}]}'
curl -s -X POST localhost:3000/admin/prices -H "$ADMIN" -H 'content-type: application/json' \
  -d '{"provider":"mock","model":"mock-small","input_usd_per_1m":"0.15","output_usd_per_1m":"0.60"}'
curl -si localhost:3000/v1/chat/completions -H 'authorization: Bearer <key>' -H 'content-type: application/json' \
  -d '{"model":"rapido","messages":[{"role":"user","content":"Olá!"}]}' | grep -i '^x-gateway'
# x-gateway-provider: mock
# x-gateway-cost-usd: 0.000013
curl -s localhost:3000/v1/models -H 'authorization: Bearer <key>'   # {"object":"list","data":[{"id":"rapido","object":"model","created":…,"owned_by":"portunus"}]}
```

## Embeddings: `POST /v1/embeddings`

Mesma chave, mesmo `baseURL` e mesma esteira do chat, com os mesmos headers ([ADR 019](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/docs/adr/019-contrato-de-embeddings.md)). Campos aceitos: `model` (alias), `input` (texto ou lista de 1 a 2048 textos, nenhum vazio; ids de tokens são recusados), `encoding_format` (`float` ou `base64`, o padrão do SDK, repassado ao provedor), `dimensions` e `user`. O custo usa só o preço de entrada.

```ts
const { data } = await client.embeddings.create({ model: 'vetores', input: ['um texto', 'outro'] });
```

## Demo de pronto: tenant, chave, aliases, custo, streaming e revogação

Com o Compose `core` de pé, as migrations aplicadas e o gateway rodando (`pnpm dev`) com `MOCK_PROVIDER_BASE_URL` apontando para o mock:

```bash
pnpm --filter @portunus/gateway demo                          # http://localhost:3000
pnpm --filter @portunus/gateway demo http://localhost:3200    # outra URL base
```

A parte de streaming tem duas metades. A segunda precisa de uma **segunda instância do gateway**, em outra porta, apontada para um cenário lento com corte (o gateway não repassa headers do cliente ao provedor, então o cenário vai na URL do provedor). As duas instâncias usam o mesmo Postgres e o mesmo Redis. Para a demo conferir o custo e os desfechos no log, redirecione o stdout de cada gateway para um arquivo e passe os caminhos:

```bash
pnpm build
cd apps/gateway
node dist/main.js > /tmp/gateway.log &                                    # PORT=3000, MOCK_PROVIDER_BASE_URL=http://localhost:3001/v1
PORT=3100 MOCK_PROVIDER_BASE_URL='http://localhost:3001/scenarios/chunk-delay=300;error=stream-cut;cut-after=6/v1' \
  node dist/main.js > /tmp/slow-gateway.log &
GATEWAY_LOG_FILE=/tmp/gateway.log SLOW_GATEWAY_LOG_FILE=/tmp/slow-gateway.log \
  pnpm demo http://localhost:3000 http://localhost:3100
```

Sem o segundo argumento, a segunda metade sai como `SKIP`; sem as variáveis de log, só os passos que leem o log saem como `SKIP`. O log do mock é lido com `docker compose logs` (pelo `scripts/compose.mjs`), então o mock precisa estar no Compose.

O script usa o `ADMIN_API_KEY` de `apps/gateway/.env` (ou do ambiente) e faz, nesta ordem, cada passo com o SDK oficial da OpenAI configurado só com `baseURL` e `apiKey`:

1. cria um tenant com nome único e emite uma chave;
2. cria (ou atualiza, se já existirem) os aliases `rapido` → `mock/mock-small`, `inteligente` → `mock/mock-large` e `vetores` → `mock/mock-embed`, cada um com um preço diferente;
3. chama `client.models.list()` e confere que os três aliases aparecem;
4. chama `rapido` e `inteligente` e imprime o modelo real, `x-gateway-provider` e `x-gateway-cost-usd`, conferindo o custo contra o preço calculado à mão;
5. cadastra um preço novo para `mock-small`, chama `rapido` de novo (custo novo) e recalcula a chamada anterior com o período do histórico que a contém (custo igual ao do header da época);
6. chama `client.embeddings.create(...)` com `vetores`;
7. chama com `model: "gpt-4o-mini"` (não é alias) e imprime o `NotFoundError` (`404`, `model_not_found`), e com `temperature: 5` e imprime o `BadRequestError` (`400`, `param: "temperature"`);
8. se houver `OPENAI_API_KEY` no ambiente da demo e no do gateway, cria o alias `openai-mini` e chama a OpenAI de verdade (opcional e manual; sem a chave, o passo sai como `SKIP`);
9. faz dois streams com `inteligente`, sem e com `include_usage`: confere que todos os chunks têm o mesmo `id`, `created` e `model` real, `role` no primeiro e um `finish_reason`, os headers (`text/event-stream`, `x-gateway-provider`, sem `x-gateway-cost-usd`), que sem `include_usage` nenhum chunk traz `usage` e o texto juntado é igual ao do modo síncrono, e que com `include_usage` o último chunk tem `choices: []` e o `usage`; depois confere no log (`GATEWAY_LOG_FILE`) a `inference completed` de cada stream, com `stream: true` e o custo em micro-USD igual ao calculado à mão;
10. pela segunda instância: um stream cortado pelo provedor no meio (deltas e depois `APIError` `provider_error`, sem `[DONE]`) e um stream abortado com `AbortController` depois de dois deltas; confere no log do mock a linha `client closed the connection before the response finished` daquele `x-request-id` e, no log da segunda instância (`SLOW_GATEWAY_LOG_FILE`), a `error` `inference stream failed` do corte e a `info` `inference cancelled` do abort;
11. revoga a chave e repete `models.list()`, que agora recebe `AuthenticationError` (`401`, `invalid_api_key`).

Cada passo imprime `PASS`, `SKIP` ou `FAIL`, e o processo sai com código `1` no primeiro passo que falhar. A chave completa nunca é impressa, só o prefixo visível. Cada execução cria um tenant novo, porque ainda não existe rota para apagar tenants.

O mesmo fluxo com `curl`:

```bash
ADMIN="authorization: Bearer $(grep ^ADMIN_API_KEY apps/gateway/.env | cut -d= -f2)"
curl -s -X POST localhost:3000/admin/tenants -H "$ADMIN" -H 'content-type: application/json' -d '{"name":"acme"}'
curl -s -X POST localhost:3000/admin/tenants/<tenant_id>/api-keys -H "$ADMIN"     # a "key" aparece só nesta resposta
curl -s localhost:3000/v1/models -H 'authorization: Bearer <key>'                 # {"object":"list","data":[…aliases…]}
curl -s -X DELETE localhost:3000/admin/tenants/<tenant_id>/api-keys/<key_id> -H "$ADMIN" -o /dev/null -w '%{http_code}\n'   # 204
curl -s localhost:3000/v1/models -H 'authorization: Bearer <key>'                 # 401 invalid_api_key
```

## Medição de overhead com k6

O cenário [load-tests/chat-completions-overhead.js](./load-tests/chat-completions-overhead.js) envia o mesmo `POST /v1/chat/completions` direto ao mock e depois pelo gateway (pelo alias `k6-overhead`, com preço, que o `setup()` cria ou atualiza; a rodada aborta se a resposta não trouxer `x-gateway-cost-usd`), em taxa de chegada constante (executor `constant-arrival-rate`), com aquecimento antes da janela medida, e imprime p50, p95, p99, req/s, taxa de erro e o overhead (gateway − direto) de cada percentil. O k6 roda pela imagem Docker oficial, na versão de `K6_IMAGE` do [infra/.env](./infra/.env), sem instalação local. O `setup()` do k6 cria um tenant e uma chave pela API de admin a cada execução.

Com o Compose `core` de pé e as migrations aplicadas, suba o gateway em modo de produção, com o mock em latência fixa:

```bash
pnpm build
cd apps/gateway
NODE_ENV=production MOCK_PROVIDER_BASE_URL=http://localhost:3001/scenarios/latency=50/v1 node --env-file-if-exists=.env dist/main.js > /tmp/gateway.log
```

Em outro terminal, na raiz:

```bash
ADMIN_API_KEY=$(grep ^ADMIN_API_KEY apps/gateway/.env | cut -d= -f2) pnpm load:overhead
RATE=500 MEASURED_SECONDS=120 ADMIN_API_KEY=... pnpm load:overhead    # outra taxa e outra janela
```

| Variável           | Padrão                             | Para que serve                                                                   |
| ------------------ | ---------------------------------- | -------------------------------------------------------------------------------- |
| `ADMIN_API_KEY`    | obrigatória                        | A mesma do gateway; o `setup()` cria o tenant e a chave com ela                  |
| `RATE`             | `200`                              | Requisições iniciadas por segundo, em cada alvo                                  |
| `MOCK_LATENCY_MS`  | `50`                               | Latência fixa do mock; tem de ser a mesma do `MOCK_PROVIDER_BASE_URL` do gateway |
| `WARMUP_SECONDS`   | `15`                               | Aquecimento de cada alvo, fora das estatísticas                                  |
| `MEASURED_SECONDS` | `60`                               | Janela medida de cada alvo                                                       |
| `GATEWAY_URL`      | `http://host.docker.internal:3000` | Gateway visto de dentro do container do k6; a porta vem de `GATEWAY_PORT`        |
| `MOCK_URL`         | `http://host.docker.internal:3001` | Mock visto de dentro do container do k6; a porta vem de `MOCK_HOST_PORT`         |

Se o gateway não estiver apontando para o mesmo cenário de latência, o `setup()` aborta com a URL esperada.

A rodada só vale se os dois alvos tiverem respostas medidas, nenhum erro e nenhuma iteração descartada (`dropped_iterations`, sinal de VUs insuficientes). Caso contrário, o resumo imprime `invalid` com o motivo de cada alvo, no lugar de `met` ou `NOT met`, e os thresholds do k6 falham, então o comando sai com código diferente de zero. Um p95 calculado só sobre as respostas boas, ou sem nenhuma amostra do gateway, subestimaria o overhead.

`host.docker.internal` só alcança o host no Docker Desktop (macOS e Windows). No Linux, o `host-gateway` aponta para o IP da bridge, e o mock e o gateway, publicados em `127.0.0.1`, não respondem nesse endereço: o `setup()` aborta. Nesse caso, rode a mesma imagem com a rede do host e aponte para `localhost` (não testado aqui, a medição de referência é em macOS):

```bash
docker run --rm --network host -v "$PWD/load-tests:/load-tests:ro" \
  -e ADMIN_API_KEY=... -e GATEWAY_URL=http://localhost:3000 -e MOCK_URL=http://localhost:3001 \
  "$(grep ^K6_IMAGE infra/.env | cut -d= -f2)" run /load-tests/chat-completions-overhead.js
```

Gerador, gateway, mock, Postgres e Redis dividem a mesma máquina: os números valem como comparação relativa, e a meta do [ARQUITETURA §13](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/ARQUITETURA.md) é overhead p95 < 20 ms.

Medição de referência (2026-12-03; Apple M2 de 8 núcleos, 8 GiB, macOS 15.3, Node 22.23.5, Docker Desktop com Engine 29.7.2, k6 2.4.0; mock a 50 ms; 15 s de aquecimento e 60 s medidos por alvo; logs em `info`):

| Taxa      | Direto p50 / p95 / p99 | Gateway p50 / p95 / p99 | Overhead p50 / p95 / p99 | Erros |
| --------- | ---------------------- | ----------------------- | ------------------------ | ----- |
| 200 req/s | 51,0 / 52,0 / 52,8 ms  | 52,2 / 53,9 / 57,3 ms   | 1,3 / 1,9 / 4,5 ms       | 0 %   |
| 500 req/s | 50,8 / 51,9 / 52,9 ms  | 52,0 / 56,5 / 64,6 ms   | 1,2 / 4,6 / 11,8 ms      | 0 %   |

A linha de 200 req/s é a rodada mediana de três (overhead p95 entre 1,7 e 2,2 ms). As duas metas do ARQUITETURA §13 medidas aqui são atingidas: overhead p95 < 20 ms e ≥ 500 req/s contra o mock.

Medição do E4 (2026-12-18; AMD Ryzen 5 3600X com 6 núcleos e 12 threads, 16 GB, Windows 11 Pro, Docker Desktop 4.86 com WSL2, Node 22.23.5, `NODE_ENV=production`; alias com preço, router e custo na esteira), **pareada com o E3 na mesma máquina** (a `main` num worktree, com o cenário do E3, alternando E3 e E4):

| Código | 200 req/s, overhead p95 | 500 req/s, overhead p95 | Erros |
| ------ | ----------------------- | ----------------------- | ----- |
| E3     | 3,6 e 3,1 ms            | 26,3 e 17,8 ms          | 0 %   |
| E4     | 3,5 e 3,0 ms            | 14,1 e 15,7 ms          | 0 %   |

A 200 req/s, o E4 não acrescenta overhead mensurável ao E3, e a meta é atingida. A 500 req/s (sustentados, sem erro), a cauda desta máquina oscila em torno dos 20 ms com os dois códigos, e algumas rodadas têm iterações descartadas: é o joelho do Docker Desktop no Windows, não do E4. Os números do Mac e do Windows não se comparam entre si; para comparar dois épicos, meça os dois na mesma máquina. Uma primeira tentativa, num notebook com proxy, ficou `invalid` com timeouts de 30 s no encaminhamento do Docker Desktop: se o k6 mostrar timeouts que o gateway não tem quando chamado do host, desconfie da rede antes do código. O detalhe está na seção "Fechamento do épico" da [spec do E4](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/docs/specs/e4-aliases-precos-e-custo/spec.md).

O ADR 008 previa comparar o `FastifyAdapter` com o adapter Express do Nest. Com o mesmo script, numa branch descartável (nunca mergeada), o Fastify ficou ~0,3 ms mais rápido no overhead p50 (1,2–1,3 contra 1,5 ms a 200 req/s) e empatou no p95; o detalhe está no [ADR 008](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/docs/adr/008-fastify-em-vez-de-express-no-nestjs.md).

A lista completa de comandos está na seção 2 do [CLAUDE.md](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/CLAUDE.md), no repo setup.

## CI e proteção da `main`

O workflow [ci](./.github/workflows/ci.yml) roda em todo PR e em todo push na `main`, com dois jobs: `quality` (typecheck, lint, format:check, test, build) e `integration` (test:int). A proteção da `main` é configurada no GitHub, não no código: PR obrigatório, squash merge e os jobs `quality` e `integration` como checks exigidos. Renomear um job solta a proteção sem aviso, então o nome do job faz parte do contrato.
