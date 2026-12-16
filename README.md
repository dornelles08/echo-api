# echo-api

API HTTP do Echo — upload de mídia, transcrição assíncrona e geração de resumos.

## Stack

- Node.js 24 + TypeScript
- Fastify 5
- PostgreSQL + Drizzle ORM
- Redis + BullMQ (apenas publicação de jobs)
- MinIO / S3 para armazenamento
- Zod para validação de payloads
- Biome (lint/format), tsup (build), Vitest (testes)

## Responsabilidades

Este repositório é o **dono do schema do PostgreSQL**. O worker (`echo-worker`) apenas lê e
escreve nas tabelas existentes; ele nunca roda migrations.

Responsabilidades da API:

- autenticação (JWT + refresh token em cookie)
- cadastro de usuários e atribuição do plano `Free`
- upload de arquivos para o storage
- criação de mídias e publicação na fila de transcrição
- listagem/detalhe de mídias, tags, planos e templates de resumo
- publicação de jobs de resumo
- expurgo (cron) de arquivos no storage cuja retenção do plano expirou
- migrations e seeds do banco

## Estrutura

```
src/
  contracts/        # schemas e tipos HTTP (zod)
  domain/           # regras de negócio (entities, use-cases, repositories)
  infra/
    database/drizzle/   # schema, client, mappers, repositories, migrations e seeds
    http/               # controllers, routes, middlewares, presenters
    factories/          # composição dos use-cases
    service/            # storage, criptografia, fila
    jobs/               # jobs agendados (node-cron) executados no processo da API
    env/                # validação das variáveis de ambiente
  app.ts            # factory do Fastify
  server.ts         # bootstrap
drizzle/            # migrations SQL geradas pelo drizzle-kit
tests/
  setup-env.ts      # defaults mínimos de env para todos os testes
  e2e/              # suíte e2e (Postgres descartável, schema por arquivo)
```

## Setup

Requisitos: Node.js 24+, pnpm, e (opcional) Docker para Postgres/Redis/MinIO.

```bash
pnpm install
cp .env.example .env
```

Subir a infraestrutura local:

```bash
docker compose up -d postgres redis minio createbuckets
```

Aplicar migrations e seeds:

```bash
pnpm db:migrate
pnpm db:seed
```

O seed é idempotente e a definição em `src/infra/database/drizzle/seeds/plans.ts`
é a fonte da verdade dos planos: rodar de novo cria os ausentes e atualiza os
divergentes (preservando `id` e IDs da Stripe). Depois, sincronize com a Stripe
(`STRIPE_SECRET_KEY` test/live conforme o ambiente):

```bash
pnpm billing:sync-prices
```

No homelab, o deploy (`.github/workflows/deploy.yml`) executa as três etapas
nesta ordem — migrations → seed → sync Stripe — antes de subir a nova imagem;
se qualquer uma falhar, o deploy é reprovado e a versão atual continua no ar.

Rodar em desenvolvimento:

```bash
pnpm dev          # tsx watch + pino-pretty
pnpm build        # gera dist/server.js
pnpm start        # executa o build
```

### Stack completo com Docker

O `docker-compose.yml` também sobe a API e aplica migrations/seeds automaticamente:

```bash
docker compose up -d --build
```

Para subir também o worker (`echo-worker`) e o frontend (`echo-web`), clone os três
repositórios como diretórios irmãos e use o profile `full`:

```bash
docker compose --profile full up -d --build
```

O compose espera `../echo-worker` e `../echo-web`; use `ECHO_WORKER_PATH` e
`ECHO_WEB_PATH` para apontar para outros caminhos. Nesse profile o worker roda com
`WHISPER_MODE=fake` e `SUMMARY_MODE=fake`, o que permite testar o fluxo completo
sem baixar modelos nem usar a OpenAI.

Serviços expostos:

| Serviço | URL |
| --- | --- |
| API | http://localhost:3333 |
| Web | http://localhost:3000 |
| MinIO API | http://localhost:9000 |
| MinIO Console | http://localhost:9001 (`minioadmin` / `minioadmin`) |
| PostgreSQL | `postgres://echo:echo@localhost:5432/echo` |
| Redis | `localhost:6379` |

### Smoke test end-to-end

Com o stack completo no ar, rode:

```bash
./scripts/e2e.sh
```

O script cria um usuário, faz upload de um WAV de 1s, cria a mídia, espera a
transcrição, solicita o resumo e valida o resultado persistido. Requer `curl` e
`python3`; use `BASE_URL` para apontar para outra API.

## Testes

A suíte tem dois projetos (Vitest Projects):

| Projeto | Escopo | Como funciona |
| --- | --- | --- |
| `unit` | `src/**/*.spec.ts` | testes unitários de domínio e de infra (repositórios in-memory) |
| `e2e` | `tests/e2e/**/*.e2e.spec.ts` | testes HTTP de ponta a ponta com `app.inject` |

Detalhes do `e2e`:

- banco PostgreSQL real e **descartável** (`docker-compose.e2e.yml`, porta 5433; ou um Postgres
  descartável no homelab/rede privada via `E2E_DATABASE_URL`). Hosts públicos não são aceitos e
  não existe fallback para `DATABASE_URL` de desenvolvimento/produção;
- cada arquivo de teste ganha um **schema próprio** (`e2e_<timestamp>_<uuid>`), criado antes e
  apagado (`DROP SCHEMA ... CASCADE`) depois; as migrations de `drizzle/` são aplicadas no schema;
- filas BullMQ são substituídas por uma fila em memória (`tests/e2e/helpers/memory-queue.ts`) que
  registra os jobs publicados — o e2e não depende de Redis;
- storage roda em modo `local` num diretório temporário;
- a cada teste as tabelas são truncadas e os seeds de planos/templates re-aplicados;
- cobre health, CORS, cadastro/login/refresh, `/me`, planos, templates, tags, CRUD de mídias,
  paginação/filtros, upload (incl. cotas e planos) e o job de expurgo de arquivos expirados.

Com Docker disponível (padrão):

```bash
pnpm e2e:db:start   # sobe o Postgres descartável na 5433 (ou pnpm test:e2e sobe sozinho)
pnpm test:e2e
pnpm e2e:db:stop    # derruba e apaga tudo
```

Sem Docker, aponte `E2E_DATABASE_URL` para um Postgres **descartável** em rede privada
(RFC1918 ou `.local`, ex.: homelab) — hosts públicos são rejeitados:

```bash
E2E_DATABASE_URL=postgresql://echo:echo@192.168.0.10:5433/echo_e2e pnpm test:e2e
```

(O schema `e2e_*` é criado e destruído no próprio arquivo de teste.)

Scripts:

| Script | Descrição |
| --- | --- |
| `pnpm test` | roda unit + e2e |
| `pnpm test:unit` | roda apenas `src/**/*.spec.ts` |
| `pnpm test:e2e` | roda apenas `tests/e2e/**/*.e2e.spec.ts` |
| `pnpm test:cov` | cobertura (v8) |

## Git hooks (husky)

`pnpm install` configura o husky automaticamente (script `prepare`). Os hooks versionados ficam em `.husky/`:

| Hook | Quando | Roda |
| --- | --- | --- |
| `pre-commit` | antes do commit | `pnpm lint` + `pnpm typecheck` |
| `pre-push` | antes do push | `pnpm test` |

Para pular os hooks pontualmente (não recomendado): `git commit --no-verify` / `git push --no-verify`.

## Scripts

| Script | Descrição |
| --- | --- |
| `pnpm dev` | servidor em watch mode |
| `pnpm build` | bundle ESM em `dist/` |
| `pnpm start` | executa `dist/server.js` |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm test` | roda unit + e2e (Postgres descartável; ver seção Testes) |
| `pnpm test:unit` | roda apenas os testes unitários |
| `pnpm test:e2e` | roda apenas os testes e2e |
| `pnpm test:cov` | cobertura com v8 |
| `pnpm lint` | Biome check |
| `pnpm lint:fix` | Biome check + fix |
| `pnpm db:generate` | gera migration a partir do schema |
| `pnpm db:migrate` | aplica migrations |
| `pnpm db:push` | sincroniza schema sem migration (apenas dev) |
| `pnpm db:studio` | Drizzle Studio |
| `pnpm db:seed` | popula planos e templates de resumo |
| `pnpm billing:sync-prices` | sincroniza planos do banco com Stripe (Product `Echo <Plano>`/Price); `-- --dry-run` só inspeciona |

## Variáveis de ambiente

| Variável | Descrição |
| --- | --- |
| `NODE_ENV` | `dev`, `test` ou `production` |
| `PORT` | porta HTTP (default `3333`) |
| `CLIENT_ORIGIN` | origens permitidas no CORS (separadas por vírgula, com suporte a `*`, ex.: `http://localhost:*`) |
| `DATABASE_URL` | connection string do PostgreSQL |
| `DATABASE_POOL_SIZE` | tamanho do pool (default `10`) |
| `REDIS_HOST` / `REDIS_PORT` / `REDIS_USERNAME` / `REDIS_PASSWORD` | conexão do BullMQ (username/password opcionais — AUTH/ACL) |
| `JWT_SECRET` | segredo dos tokens |
| `JWT_EXPIRES_IN` | validade do access token (default `1h`) |
| `JWT_REFRESH_EXPIRES_IN` | validade do refresh token (default `7d`) |
| `STORAGE_TYPE` | `local` ou `s3` |
| `UPLOAD_DIR` | diretório usado quando `STORAGE_TYPE=local` |
| `MINIO_*` | endpoint, credenciais, bucket, SSL e região do storage |
| `SENTRY_DSN` | opcional; Sentry desabilitado quando vazio |
| `CLEANUP_EXPIRED_FILES_CRON` | padrão cron do job de expurgo de arquivos expirados (default `0 3 * * *`; use `disabled` para desligar) |

## Jobs agendados

### Expurgo de arquivos expirados (MinIO/S3)

O processo da API registra um cron (via `node-cron`, padrão `0 3 * * *`, configurável em
`CLEANUP_EXPIRED_FILES_CRON`; use `disabled` para desligar) que remove do storage os arquivos
de mídias cuja retenção, definida pelo plano do dono da mídia, já venceu.

Regras:

- A retenção é contada a partir do `created_at` da mídia.
- Áudios usam `plans.audio_retention_days`; vídeos usam `plans.video_retention_days`.
- Retenção `0` significa "nunca expira" e o arquivo é ignorado pelo job.
- Apenas o objeto no storage é apagado. O registro em `medias` é mantido
  (transcrição, resumo, segmentos etc.); `storage_key` é limpo e `url` é esvaziada.
  Mídias sem `storage_key` não são reprocessadas.
- Falhas individuais não interrompem o lote: o job loga os erros e tenta de novo na próxima execução.

## Endpoints

Todas as rotas HTTP ficam sob o prefixo `/api` (no homelab, atrás do proxy reverso, o caminho externo é `/echo/api/...`).

Autenticação (BetterAuth):

- `GET|POST /api/auth/*` — sign-up/sign-in/sign-out/sessão via cookie httpOnly (client `better-auth`)
- `POST /api/auth/logout` — revoga o refresh token
- `GET /api/auth/providers` — providers sociais configurados
- `GET /api/me` — perfil + plano + minutos usados no ciclo
- `GET|POST /api/me/subscription/*` — assinatura, checkout, portal, pagamentos

Arquivos e mídias:

- `POST /api/files/upload` — multipart; retorna `{ url, key, filename, duration }`
- `POST /api/medias` — cria a mídia e publica na fila de transcrição
- `GET /api/medias` — lista com filtros (`type`, `status`, `language`, `tags`) e paginação
- `GET /api/medias/:mediaId` — detalhe (404 quando não encontrada)
- `POST /api/medias/:mediaId/summary` — publica job de resumo (`prompt` + `instructions` opcional)
- `GET /api/tags` — tags do usuário
- `GET /api/plans` — planos ativos
- `GET /api/summary-templates` — templates de resumo
- `POST /api/webhooks/stripe` — webhook Stripe (raw body/HMAC; externo: `/echo/api/webhooks/stripe`)
- `GET /api/health` — status das dependências

`POST /api/files/upload` **não** cria mídia. O fluxo esperado é:

1. `POST /api/files/upload` → `{ url, key, filename, duration }`
2. `POST /api/medias` com `url`, `storageKey` (o `key`), `filename`, `duration`, `type`, `language`

## Schema do banco

Tabelas: `plans`, `users`, `usage_counters`, `summary_templates`, `medias`.

- IDs são `uuid`
- `medias.segments` é `jsonb`
- `medias.summary` e `medias.tags` são `text[]` (índice GIN em `tags`)
- `usage_counters` é a fonte de verdade dos minutos consumidos no ciclo
- `medias.usage_debited_at` garante idempotência do débito de minutos pelo worker

Fluxo de alteração de schema:

```bash
# edite src/infra/database/drizzle/schema.ts
pnpm db:generate   # cria drizzle/000N_*.sql
pnpm db:migrate    # aplica
```

## Contrato com o worker

A API publica em duas filas BullMQ:

`media_transcription_queue`

```json
{
  "mediaId": "uuid",
  "url": "https://...",
  "storageKey": "uuid-filename.ext"
}
```

`media_summary_queue`

```json
{
  "mediaId": "uuid",
  "prompt": "prompt final já composto"
}
```

O prompt enviado na fila de resumo já é o texto final (template base + instruções do usuário) e
também fica salvo em `medias.summaryPrompt`.

## Estrutura de resposta de erro

Erros de domínio são mapeados para HTTP nos controllers:

- `EntityNotFoundError` → `404`
- `VideoNotAllowedError` → `403`
- `PlanLimitExceededError` → `402`
- `InvalidStatusError` → `400`
- `SummaryAttemptsExceededError` → `409`
- e-mail duplicado no cadastro → `409`
- credenciais inválidas → `401`
