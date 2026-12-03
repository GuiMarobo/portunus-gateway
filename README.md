# Portunus Gateway

Gateway compatível com a API da OpenAI que fica entre as aplicações e os provedores de LLM, concentrando num único ponto o controle de custo, cache, limites, resiliência, observabilidade e avaliação de qualidade. É um projeto de aprendizado: o objetivo é construir, passo a passo e com cada decisão registrada, o tipo de sistema que um dev pleno encontra em produção. O porquê está em [CONTEXT.md](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/CONTEXT.md), o como em [ARQUITETURA.md](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/ARQUITETURA.md) e o andamento em [ROADMAP.md](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/ROADMAP.md), todos no repo [portunus-gateway-setup](https://github.com/GuiMarobo/portunus-gateway-setup), que guarda a documentação de apoio, as specs e as instruções do agente.

> **Estado atual (E2 concluído):** monorepo, ferramental de qualidade, CI, o **provedor mock** ([apps/mock-provider](./apps/mock-provider/README.md)), que imita a API da OpenAI com respostas determinísticas e falhas sob demanda, e um gateway com **tenants, chaves de API e autenticação**. O operador cria tenants e emite e revoga chaves pelas rotas `/admin`, protegidas por uma credencial própria. As aplicações autenticam com `Authorization: Bearer <chave>` pelo SDK oficial da OpenAI, e a primeira rota protegida é `GET /v1/models`, que ainda devolve uma lista vazia. Ainda não há rota de inferência no gateway; ela chega no E3.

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

docker compose -f infra/docker-compose.yml --profile core up -d --wait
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
- **Encerrar:** `Ctrl+C` no `pnpm dev` dispara o graceful shutdown; `docker compose -f infra/docker-compose.yml --profile core down` derruba a infra (`-v` apaga os volumes).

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

Variáveis que entraram no E3 (o provedor upstream do E3 é sempre o mock):

| Variável                | Padrão                      | Para que serve                                                                                                                                                                                                                                                                                                                                 |
| ----------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PROVIDER_BASE_URL`     | obrigatória                 | Raiz `/v1` do provedor, `http://` ou `https://`, sem barra final. O mock local é `http://localhost:3001/v1`; um cenário fixo do mock vai no caminho (`http://localhost:3001/scenarios/error=500/v1`)                                                                                                                                           |
| `PROVIDER_API_KEY`      | obrigatória                 | Chave enviada ao provedor em `Authorization: Bearer`, sem espaços. Nunca é ecoada no erro de configuração e é redigida no log. O mock aceita qualquer valor                                                                                                                                                                                    |
| `PROVIDER_TIMEOUT_MS`   | `30000` (100 a 300000)      | Tempo máximo de uma chamada ao provedor, da conexão ao fim do corpo ([ADR 015](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/docs/adr/015-limites-e-erros-do-provedor.md))                                                                                                                                                     |
| `CHAT_BODY_LIMIT_BYTES` | `1048576` (1024 a 16777216) | Maior corpo de requisição aceito, em bytes (não em caracteres: acento e emoji ocupam mais de 1 byte em UTF-8). Vale para o servidor inteiro; acima dele a resposta é `413` no formato da OpenAI, antes do parse do JSON ([ADR 015](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/docs/adr/015-limites-e-erros-do-provedor.md)) |

O limite de corpo é checado pelo Fastify ao ler o corpo, antes do guard de autenticação do Nest. Por isso um corpo grande demais recebe `413` mesmo sem chave (e não `401`): um anônimo consegue fazer o gateway ler até `CHAT_BODY_LIMIT_BYTES` antes de ser recusado. Com `content-length` acima do limite, a recusa é imediata, sem ler o corpo; sem `content-length` (_chunked_), o Fastify conta os bytes e corta ao passar do limite.

O `PROVIDER_TIMEOUT_MS` padrão (30 s) é maior que o `SHUTDOWN_TIMEOUT_MS` (8 s): uma inferência em andamento durante o desligamento pode ser cortada. A política de dreno de inferências fica para o E7/E16.

Se a porta 5432 do host já estiver ocupada e o Compose subir com `POSTGRES_HOST_PORT=55432`, ajuste a porta no `DATABASE_URL` do `.env`. O `pnpm db:migrate` usa o `DATABASE_URL` do ambiente ou, na falta dele, o de `apps/gateway/.env`.

## Demo do E2: tenant, chave e revogação

Com o Compose `core` de pé, as migrations aplicadas e o gateway rodando (`pnpm dev`):

```bash
pnpm --filter @portunus/gateway demo                          # http://localhost:3000
pnpm --filter @portunus/gateway demo http://localhost:3100    # outra URL base
```

O script usa o `ADMIN_API_KEY` de `apps/gateway/.env` (ou do ambiente) e faz, nesta ordem: cria um tenant com nome único, emite uma chave, chama `client.models.list()` pelo SDK oficial da OpenAI com essa chave, revoga a chave e repete a chamada, que agora recebe `AuthenticationError` (`401`, `invalid_api_key`). Cada passo imprime `PASS` ou `FAIL`, e o processo sai com código `1` no primeiro passo que falhar. A chave completa nunca é impressa, só o prefixo visível. Cada execução cria um tenant novo, porque ainda não existe rota para apagar tenants.

O mesmo fluxo com `curl`:

```bash
ADMIN="authorization: Bearer $(grep ^ADMIN_API_KEY apps/gateway/.env | cut -d= -f2)"
curl -s -X POST localhost:3000/admin/tenants -H "$ADMIN" -H 'content-type: application/json' -d '{"name":"acme"}'
curl -s -X POST localhost:3000/admin/tenants/<tenant_id>/api-keys -H "$ADMIN"     # a "key" aparece só nesta resposta
curl -s localhost:3000/v1/models -H 'authorization: Bearer <key>'                 # {"object":"list","data":[]}
curl -s -X DELETE localhost:3000/admin/tenants/<tenant_id>/api-keys/<key_id> -H "$ADMIN" -o /dev/null -w '%{http_code}\n'   # 204
curl -s localhost:3000/v1/models -H 'authorization: Bearer <key>'                 # 401 invalid_api_key
```

A lista completa de comandos está na seção 2 do [CLAUDE.md](https://github.com/GuiMarobo/portunus-gateway-setup/blob/main/CLAUDE.md), no repo setup.

## CI e proteção da `main`

O workflow [ci](./.github/workflows/ci.yml) roda em todo PR e em todo push na `main`, com dois jobs: `quality` (typecheck, lint, format:check, test, build) e `integration` (test:int). A proteção da `main` é configurada no GitHub, não no código: PR obrigatório, squash merge e os jobs `quality` e `integration` como checks exigidos. Renomear um job solta a proteção sem aviso, então o nome do job faz parte do contrato.
