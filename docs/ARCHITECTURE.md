# ModelHub architecture

## Boundaries

- `src/app/api` adapts HTTP only. It validates input, delegates to the domain, and serializes the public contract.
- `src/server/llm-gateway` owns protocol translation, account selection, provider execution and fallback. Its `engine` is isolated from Next.js and local storage details through `engine/host` seams.
- `src/server/llm-gateway/auth` is a **peer of `engine`, not inside it**, and reaches `src/lib/db/repos` directly — `connectionsRepo`, `proxyPoolsRepo`, `apiKeysRepo`, `modelAvailabilityRepo`, `settingsRepo`. `tests/unit/hostSeam.test.ts` covers what is under `engine/`, so the seam is exhaustive for the engine and not for the gateway as a whole. Read "everything the gateway touches is in `host/`" and you will underestimate the surface by those five repos; account selection, the mutex and the fallback loop all live here. Kept this way on purpose: the seam exists for testability, and `accountSelection` is already testable by mocking those repos.
- `src/shared/llm-catalog` is the server registry projection. `src/shared/constants/providers.ts` is its typed, client-safe dashboard projection; UI code must use its selectors instead of recoding category or authentication rules.
- `src/lib/db` owns persistence. One database — Neon Postgres — reached through a single adapter that translates `?` placeholders and restores camelCase column names, so repo SQL reads the way it always did. The schema is declarative (`schema.ts`) and synced additively on boot — skipped when `_meta.schemaHash` already matches the declared schema, so an unchanged cold start costs one SELECT instead of ~90 round trips; there is no versioned migration chain. Provider availability is normalized in `modelAvailability`; `providerConnections.testStatus` means a connection test result only.
- **A conversation id is unique within an account, not globally.**
  `harnessConversations` was the one per-conversation table keyed on `id`
  alone, so an id one account held was an id another account could never write.
  The upsert that matched nothing threw *inside the sync transaction*, rolling
  back every other conversation and every deletion in the same payload — and
  the client re-sent the same id on its next change, so the account stopped
  syncing permanently. A sync now reports such an id in `rejected` and writes
  the rest. Existing databases need the key swapped by hand (`syncSchema` adds
  the unique index the upsert conflicts on, but never rewrites a primary key):

  ```sql
  ALTER TABLE harnessconversations DROP CONSTRAINT harnessconversations_pkey;
  ALTER TABLE harnessconversations
    ADD CONSTRAINT harnessconversations_pkey PRIMARY KEY (userid, id);
  ```

  Until that runs, the repair above is inert and the bug is *worse* than the
  code reads: the arbiter `(userId, id)` finds no conflict, so the INSERT
  proceeds and hits the surviving global key instead — a `23505` thrown from
  inside the transaction, which is the abort the `rejected` list exists to
  avoid. Applied to the NewModelHub branch on 2026-09-11; any other database
  restored from before that date still needs it.

- **Every row belongs to a tenant — an organization.** Each table but `_meta` carries `userId`, which holds the tenant id (a personal workspace is an organization whose id is the user's), every repo filters on it, and a `TenantContext { tenantId, actorUserId, role }` rides an `AsyncLocalStorage` established at the entry points: `tenantRoute` (dashboard API, from the session's active organization), `gatewayRoute` (API key → tenant and the member who owns it), `withTenantPage` (Server Components) and `forEachTenant` (background jobs). Reaching tenant data with no owner throws rather than returning rows. Conversations, runs, their search index, personal memory and a member's keys are private to the member (`MEMBER_ROWS`). Every route — reads included — needs `admin` unless it says `{ minRole: "member" }`, and runs under the actor's access policy. Two tests hold the line: `tenantIsolation` reads the SQL, `tenantRouteCoverage` reads the routes. See `docs/superpowers/specs/2026-10-12-multi-tenant-orgs-design.md`. The team management screen was removed on 2026-10-31: the model above is unchanged and the workspace switcher still switches organizations, but creating one, inviting members and editing organization/member limits happen through Neon Auth and `PUT /api/access`, not the dashboard.
- **Access policies are a ceiling, the gateway profile is a treatment.** What a member or key may request (models, chat tool plugins, skills) is stacked in layers — organization, member, key — and every layer must allow (`accessScope.ts`); it fails closed. Each layer may also carry `limits` (requests per minute, monthly budget in US$), counted against that subject alone and checked by `usageLimits.ts` before any provider call, answering 429. What the gateway does to an allowed request stays the `GatewayProfile`.
- Identity is Neon Auth and only Neon Auth. There is no operator password, no OIDC/SAML and no way to disable login, because "logged out" would mean "owns nothing". Organizations, members and invitations are Neon Auth's organization plugin; the app only reads them to resolve the tenant (`src/lib/auth/organizations.ts`).

## Gateway profile: abilities and skills by origin

What the gateway does to a request beyond routing it — the token savers (RTK,
Caveman, Ponytail, Synapse, pxpipe, MetaBreak) and, on the public API, which
Agent Skills ride in the system prompt — is a `GatewayProfile` scoped by where
the request came from, never global and never read from the body:

- `gatewayRoute` scopes a public request to its key's `apiKeys.profile`,
  resolved lazily so routes that never reach the chat pipeline pay nothing;
- `startDurableRun` scopes a whole chat run to the conversation's
  `pluginSettings.abilities` (`sessionGatewayProfile`), and that scope wins over
  any key the worker forwards;
- outside both, `settings` answers — the pre-profile behaviour, now only a
  template for new keys and the default for an unadjusted conversation.

Skills on the API are injected with their full body: the client, not the
gateway, executes tools, so the chat's `load_skill` cannot work there. See
`docs/superpowers/specs/2026-09-29-api-key-profiles-design.md`.

## Provider model

Each provider has a unique `id`, user-facing alias, category, optional explicit authentication modes, capabilities and discovery flags. Categories organize the dashboard; commercial availability is derived by `getProviderAvailability`, and connection matching by `getProviderConnectionAuthTypes`.

Per-model failures (`402`, `429`, `502`, `503` and model-specific errors) create an availability record with reason, sanitized error and expiry. They never mark the entire connection unavailable.

**No balance is not a rate limit.** Z.ai answers an account with no balance with a `429` ("Insufficient balance… Please recharge"); treated as a rate limit it got the 2s–5min backoff, so every request a few minutes later paid the round trip to a dead account (6–10s) before falling back. An unambiguous billing text (`BILLING_ERROR_TEXTS`), a `402` or a judge verdict of `billing` keeps the account out for `COOLDOWN.billing` (30 min). The text is checked before the judge, so a verdict of `quota` cannot hand it the short backoff.

**A provider's own reset time wins.** Codex answers an exhausted account with `usage_limit_reached` and `resets_at`; the account stays out of that model until then (`MAX_RATE_LIMIT_COOLDOWN_MS`, 8 days, only bounds a nonsense timestamp). It used to be capped at 30 minutes, so an account resetting in 4 hours was retried twice an hour and every request at that moment paid a round trip per account before moving on.

**"Este modelo não faz tool calling" é erro do request, não da conta.** Um alias
que abre em vários upstreams (kilo-gateway, OpenRouter) responde `404 No
endpoints found that support tool use` quando nada atrás dele faz tool calling —
o caso comum é a variante `:free`. As `tools` vão na requisição porque a
*conversa* tem plugins ligados, não porque o turno precisa delas, então o
gateway as remove e repete a chamada uma vez (`retryWithoutTools`), e o que a
segunda tentativa responder é o que chega ao chamador — inclusive uma falha:
o primeiro erro já foi contornado, e devolver o 404 por cima de um `429` manda
o usuário procurar um switch de plugin quando a resposta era esperar, além de
tirar da conta o backoff que só é classificado a partir do status devolvido.

Esse 404 também **não rotaciona contas** (`isClientRequestError`): a conta
seguinte tem os mesmos endpoints atrás do mesmo alias, então travá-la por
`COOLDOWN.long` só empurrava o prompt para o provider free default, que o
usuário nunca escolheu. Um 404 comum continua rotacionando — esse sim quer
dizer "não nesta conta".

**Um provider que descarta `tools` diz isso no registry.** `features:
{ toolCalling: false }` (hoje `duckai`) vira `tools: false` em
`getCapabilitiesForModel`, acima do que o nome do modelo sugere —
`da/claude-haiku-4-5` herdava `tools: true` do Claude canônico. O combo smart
deixa de considerá-lo para `tool_use`, e num combo comum um pedido com `tools`
o tenta por último, sem descartá-lo. O caso que motivou: um pedido de imagem caiu
no Quillbot (removido em 2026-10-31, quando passou a exigir login), que só repassa o texto da mensagem, e o `generate_image` nunca foi
chamado.

**O tipo de um modelo descoberto vem do provider.** A Vercel AI Gateway marca
cada modelo (`language`, `image`, `video`, `speech`, …) e
`discoveredModelKind` (`aliasRepo.ts`) traduz para os nossos tipos; sem marca
continua `llm`. Antes tudo era gravado como `llm`, então os modelos de imagem
da gateway nunca chegavam ao `generate_image`. No inventário do roteamento, um
modelo com tipo é só aquele tipo: herdar os tipos do provider fazia todo modelo
de chat da Vercel ser também "de imagem".

**O padrão sem credencial é o roteador grátis do Kilo** (`kgw/kilo-auto/free`,
`freeDefault.ts`). O Kilo documenta acesso anônimo aos modelos `:free` (200
requisições/hora por IP), então uma conta sem conexão do Kilo recebe a
credencial pública para esses ids (`isAnonymousFreeModel`) — e só para eles; a
chave da conta, quando existe, sempre ganha. A OpenCode, que era o padrão,
passou a recusar com `403 FreeTierError` toda chamada de fora do app dela; um
401/403 de provider `noAuth` agora deixa o provider em cooldown por uma hora em
vez de ser tentado de novo a cada requisição.

Os "200/hora por IP" são do IP de saída, e na Vercel esse IP é compartilhado
— com todas as contas deste servidor e com outros projetos da plataforma. O
padrão sem credencial é portanto *melhor esforço*, não uma garantia: um 429
dele entra no mesmo cooldown dos providers `noAuth` (`noAuthCooldown.ts`),
aplicado só quando a chamada saiu mesmo sem chave (`credentials.id ===
"noauth"`), para que uma conta com a própria chave do Kilo nunca fique presa
nele. Quem precisa de previsibilidade conecta uma chave.

**O OpenCode Free confere o cliente em três portões, e o TLS é um deles
(2026-10-31).** O free tier só responde a quem parece o CLI v2: headers v2
(UA `opencode/latest/2.x/cli`, sessão em quatro headers, sem
`x-opencode-request`) em `/inference/v1`; no corpo, as tools `read`/`shell`
com a definição exata e o marcador `<env>` no system prompt
(`opencodeFingerprint.ts`); e o handshake TLS com a lista de cifras do
BoringSSL. O `fetch` do Node recebe `429 FreeUsageLimitError` com o resto
idêntico — medido aqui, junto com `200` pelo `wreq-js`. Por isso o executor
leva o próprio transporte (`directFetch` → `opencodeTlsClient.ts`). Um proxy
ou relay configurado continua tendo prioridade, e por ele o portão volta a
recusar. O 429 desse portão não é cota: não o trate como rate limit ao
diagnosticar. Porte de decolua/9router v0.5.111.

**Quarto portão: o vocabulário de outro cliente (2026-11-28).** Medido ao vivo
(`tests/unit/opencodeFreeLive.test.ts`, `LIVE_OPENCODE=1`): sem tools e com uma
tool genérica, 200; com `ReportFindings` + `ScheduleWakeup` (nomes do Claude
Code), `429 FreeUsageLimitError` — o mesmo 429 da cota. Então toda tool do
chamador vai com nome opaco `mcp_<sha256[:12]>` (definição, `tool_choice` e
histórico — inclusive `tool_use` no formato Claude) e a resposta restaura o
nome. Só `read`/`shell` com a definição oficial ficam no nome oficial. O
prefixo `clint_` foi ele próprio barrado upstream; troque `CALLER_TOOL_PREFIX`
só se pedidos *com* tools voltarem a falhar sozinhos. Achado de
Ebony-Vinyl/dsh-our-free-model, que documenta outros portões (13 tools
oficiais, prompt oficial completo, NBSP nas descrições) ainda não necessários
aqui — o teste ao vivo é o que decide quando forem.

Batch operations must be bounded, cancellable in the UI and report progress; automated tests use mocks only.

## O catálogo de modelos é descoberto, não embarcado

Um provider que responde a um endpoint de listagem **não embarca** array
`models:` no registry. A lista vem do provider; o que fica no repositório é só
o que uma listagem nunca devolve.

A regra vale para as três formas de listar que existem — `PROVIDER_MODELS_CONFIG`
(com a credencial da conexão), um `customResolver`, ou o `modelsFetcher` público
— e é verificada por `tests/unit/dynamicModelCatalog.test.ts`, que falha se um
provider tiver as duas coisas. Os 96 providers sem endpoint algum mantêm o
array: é o único catálogo que eles têm. Em 2026-10-31 uma varredura sondou o
`/models` de cada um deles: 44 tinham a rota (200 público, ou 401/403 onde uma
rota inexistente do mesmo host dá 404) e passaram à descoberta. Os que restam
são sessões web, APIs de mídia/busca, hosts com URL por conta (`{accountId}`,
`{region}`) e providers mistos cujo array carrega modelos de imagem/TTS que a
listagem de chat não traria (`minimax`, `minimax-cn`).

O que motivou: o Kilo Gateway embarcava 6 modelos enquanto
`api.kilo.ai/api/gateway/models` devolvia 381, e a tela mostrava os 6. Um
catálogo escrito à mão ao lado de um ao vivo envelhece em silêncio.

Três consequências que precisaram de código, não só de deleção:

- **`modelOverrides`** carrega o que a listagem não diz: `upstreamModelId`,
  `targetFormat`, `supportedFormats`, `quotaFamily`, `strip`, `kind`, `params`.
  `findModel` (`engine/config/providerModels.ts`) mescla o override sobre o
  modelo descoberto, então o roteamento continua mandando o id certo no formato
  certo sem que exista uma lista. Um provider não pode ter `models` e
  `modelOverrides` ao mesmo tempo — um é catálogo, o outro é metadado.
- **A descoberta virou automática** (`use-cases/models/ensureProviderCatalog`).
  Antes só o botão "Refresh Models" do dashboard escrevia modelos descobertos;
  sem catálogo embarcado, isso deixaria o provider invisível no chat, nos
  combos, no smart routing e no `/v1/models` até alguém abrir a tela dele. O
  `/v1/models` **espera** a descoberta de um provider conectado que ninguém
  conhece ainda e revalida os demais em `waitUntil`, com TTL de 6h gravado em
  `kv(meta)` e um cache por processo — chaveados por conta, porque o catálogo é
  descoberto com a credencial de uma conta e gravado nas linhas dela. A tela do
  provider dispara a mesma descoberta uma vez quando encontra catálogo vazio. O botão "Atualizar modelos de todos os provedores", no topo
  do combo smart, ignora o TTL e redescobre todos os providers conectados de uma
  vez (`refreshAllProviderCatalogs`, quatro por vez); um provider sem endpoint de
  listagem volta como erro na lista, sem derrubar os outros.
- **Listagem vazia é falha, não catálogo vazio.** Os resolvers que caíam no
  array embarcado quando o provider não respondia (`kimchi`, `cursor`,
  `grok-cli`, `zai-web`) devolvem erro 502 com mensagem. Servir uma lista
  congelada como se fosse a atual é o problema que esta seção existe para
  eliminar.

**Modelo que sai da listagem sai de todas as referências (decisão de
2026-10-31).** `syncDiscoveredCustomModels` apaga do catálogo o que a listagem
não devolveu e, na **mesma transação**, chama `pruneModelReferences`
(`lib/db/repos/modelReferencesRepo.ts`): combos (`models`, lanes do smart com
as `entries` alinhadas; um `classifier.model` morto desliga o desempate em vez
de virar `auto`, que mandaria prompts ao grátis anônimo ignorando
`freeFallback`/`modelScope`), aliases, a lista de
desabilitados, allowlists de `accessPolicies` e o `capacityAdapter`. Sem aviso:
antes o combo comum pagava um 404 por conta a cada 2 min por um modelo morto e
o smart guardava pinos que não casavam com nada. Só é "morto" o id que nenhuma
entrada do provider ainda carrega (outro tipo, ou uma entrada manual). Histórico
(uso, conversas) e estado que expira sozinho (cooldowns) não são tocados; combo
ou allowlist que fica vazio continua existindo; um pool do `capacityAdapter` que fica vazio é desligado (ligado e vazio ele cairia num modelo padrão que ninguém escolheu). A poda só roda quando o provider tem **uma** conexão ativa: a listagem vem de uma conta só, e com várias outra conta pode ainda servir o que esta não lista (um plano grátis enxerga menos) — aí só o catálogo é reconciliado. Um alias que aponta para o modelo morto morre junto, e as combos que citam o nome do alias são podadas também. Apagar um modelo pela tela poda as referências; "Clear All Models" não, porque o "Atualizar modelos" passa por ele e redescobre na sequência. Listagem vazia é recusada antes
da transação — reconciliá-la apagaria tudo.

## Durable runs

A chat send does not depend on the browser that started it. `POST /api/harness/runs`
writes a `harnessRuns` row, answers `202` immediately, and runs the provider
call afterwards under `waitUntil` — closing the tab, or the laptop, stops
nothing. The worker rewrites `partialText` about once a second and settles
`status` at the end; `GET /api/harness/runs/[runId]/stream` replays what has
accumulated before following along, so a client that reconnects sees the whole
answer rather than only what arrived after it returned.

Three things are deliberate:

- **The worker writes the finished answer into `harnessConversations`.** It did
  not, and could not: the client replaced that table wholesale on every
  `PUT /api/harness/sessions`, so a background write was raced away. That left
  the answer living only in `harnessRuns`, waiting to be folded in by
  `useDurableRunRecovery` — which reads only the session that happens to be
  open, and only if a browser comes back at all. Settled rows expire after
  `SETTLED_RUN_TTL_MS`, so a laptop closed for a day lost an answer the account
  had already paid for.

  Sync is incremental now (`syncHarnessConversations`): it upserts what the
  client says changed, deletes only ids it is told to delete — recording a
  tombstone so the deletion converges on every device instead of being
  re-uploaded by whichever one still had a local copy — and refuses an upsert
  older than the stored row — reporting it in `stale` so the client
  re-reads rather than overwriting. That is what makes a server-side write
  safe, and it is what makes the browser one reader of the conversation instead
  of its owner. `useDurableRunRecovery` still collects run rows, but it is now
  how a *live* tab catches up, not the only path an answer has.

  A turn the worker could not finish — out of tool steps, or out of its time
  budget — is mirrored as `error`, not `done`. Writing it as an answer would
  file a truncated turn as a complete one; not writing it at all left it to
  expire in `harnessRuns` with nothing said. Its unanswered calls ride along and
  are dropped when the conversation is next serialized.
- **Stop and navigating away are different.** Aborting locally only stops
  watching. An explicit stop `PATCH`es the row to `stopped`; the worker learns
  about it because its next progress `UPDATE ... WHERE status = 'running'`
  matches nothing.
- **A dead worker is settled by its reader.** A serverless invocation can be
  killed without reaching its own error handler — a timeout, a deploy, a dev
  server recompile. The worker therefore touches its row every 5s whatever the
  provider is doing, so silence means death rather than slowness, and any run
  quiet for `STALE_RUN_MS` (60s) is failed by the next reader. Reaping happens
  inside the watcher's poll loop, not only when it connects: the worker can die
  after a watcher has already attached, and a watcher that never reaches a
  terminal state leaves the client's send promise unsettled and its composer
  disabled.
- **A stream that ends without a terminal status is a truncated answer**, and
  the client raises it as one. Returning the fragment as a result would file an
  interrupted answer as a finished message, silently.
- **A live run is never swept.** `syncHarnessConversations` prunes runs for
  sessions missing from a sync payload, but skips `running` rows — deleting one
  under its worker loses the answer with nothing to report it. Settled rows
  also expire after `SETTLED_RUN_TTL_MS`, so a run nobody collects still goes.

Ceilings, all per-account and per-process like the rate limiter beside them:
`MAX_CONCURRENT_RUNS` (12) bounds work in flight, `MAX_WATCHERS_PER_ACCOUNT`
(8) bounds open watchers — each polls Neon on a timer, and Neon is shared by
every tenant — and the delete endpoint caps its id list. The dashboard rate
limit bounds how fast these are *started*, never how many are alive, which is
the quantity that costs anything.

**The tool loop runs in the worker** (`server/harness/tools/serverToolLoop.ts`),
so a turn that needs several tool steps finishes with nothing open. Everything
the browser's executor reaches is an HTTP route on this same server, so the work
already lived here; what lived only in the browser was the loop. Dispatch is
in-process rather than over HTTP, which is also what makes it possible: the
harness routes authenticate with the dashboard session, which a worker does not
have, while an in-process call runs inside the run's `withTenant(owner)`.

`runToolCallLoop` in the browser is still there, and still needed. Two rules
keep the two loops from ever both running a call:

- **A step is all-or-nothing.** Every tool the harness ships runs in the
  worker: search, fetch, delegation, MCP, the harness's own skill/memory/
  governance tools, and media generation. The browser loop is the safety net
  for a tool the worker has no executor for — a future one, or an MCP name that
  is not in the request body. If any call in a step is unknown to the worker,
  none of them run there and the whole set is settled onto the row, which is
  where `executeDurableChat` reads tool calls from.
- **A hand-back only happens before the worker has run anything.** Once it has,
  the earlier tool results exist only in the worker's own message list, so a
  browser continuing the chain would send a history missing them. The turn ends
  there instead and is reported unfinished.

The worker writes `tool/call` and `tool/result` into the run journal, so
server-side tool work is visible rather than text appearing from nowhere.

**Two accidents of environment had to be replaced, not moved.** The browser
base64-encoded generated audio with `btoa`, walking the bytes through
`String.fromCharCode` in 32KB chunks because that is all it had; the worker uses
`Buffer`. And the browser bounded a video poll with an `AbortSignal`, which the
worker does not have — a stop reaches it as a progress write that matches no
row. So every wait in the worker is bounded by the run's own deadline instead.

That deadline is the real ceiling: one run, every tool step included, must
finish inside one invocation (`maxDuration` 300s, and the loop gives itself
`RUN_BUDGET_MS` 240s). A video poll alone was allowed 90s, and eight of those
would be killed by the platform mid-step — leaving the row `running` for the
next reader to settle as dead, losing the whole chain. The loop watches its own
clock and stops in a state it can report. Loops genuinely longer than one
invocation need Vercel Workflow or Queues.

**Verified against the real stack, not against stubs.**
`tests/unit/serverToolLoopLive.test.ts` drives `startDurableRun` against the
real database and the account's real provider, with nothing mocked and nothing
watching the stream. It asserts two things the unit tests cannot: that a tool
call is executed and fed back into a continuation by the worker itself, and
that the `tool/call` / `tool/result` events carry `ranOn: "server"` — which only
the worker writes. `docs/CONVENTIONS.md` records why this matters: this exact
flow reached a user broken twice because every test mocked at least one edge, so
each piece was proven against a stub and the seams were proven by nothing.

The media case in that file is a partial verification by necessity. It asserts
that `generate_image` runs *in the worker*, reading the real model catalogue
against the real database — the result can only have come from
`serverMediaTools`. What it cannot assert is the provider call itself, because
that needs an image, audio or video provider connected to the account. Connect
one and the same test becomes a full verification with no changes.

**The browser's own tool executors are still there, and deliberately.** They
are now unreachable on the durable path — every tool the worker knows about it
runs itself — which makes them duplicated semantics, the thing this repository
otherwise avoids. Keeping them for one release is the cheaper mistake: the
loop is now verified live, but the three media providers' request and response
shapes are not, and that is the part a stub is worst at proving. Delete them
once a media tool has run live against a real provider.

No chat model needs the browser any more: the Puter provider, which ran the
completion inside `js.puter.com`, was removed on 2026-10-31 once its anonymous
session started requiring a login. An approval-gated write no longer needs the
browser either — the worker queues it and the operator answers whenever they
next look.

## Code Mode

The `tool-code-mode` plugin (opt-in: left out of the `standard` preset, turned
on per conversation) applies Cloudflare's Code Mode for MCP to every tool a
conversation has. The model is offered one tool, `execute_code`, whose
description names the callable tools; it writes an async function that reads
`catalog` (name, description, input schema, source) and calls
`await tools.<name>(args)`. Discovery, chaining, pagination and filtering
happen inside one call, and only what the code returns enters the context — the
tool definitions cost a fixed few hundred tokens however many MCP tools are
attached.

- **The sandbox is QuickJS** (`plugin-core/sandbox/runCodeMode.ts`), a fresh
  runtime per call: no fetch, process, require or timers. The only way out is
  the host's `callTool`; the run's `authorization` and MCP tokens never enter
  the VM. 32 MB, 25 calls, 4 concurrent, 120s (and never past the run's own
  deadline), with an interrupt handler for CPU loops.
- **The inventory comes from the persisted conversation**
  (`harness/tools/codeModeTool.ts` via `loadSessionPlugins` and
  `getSessionRuntimeTools`), filtered by the access policy — never from the
  posted `tools`, which with Code Mode on is only `execute_code`. A
  conversation that has not synced yet resolves to the defaults, where Code
  Mode is off, and the call is refused with a message saying so.
- **Each inner call is an ordinary `executeServerToolCall`**, so plugin gates,
  the untrusted-content guard, approval-gated writes (queued, answered
  "pending") and truncation hold exactly as for a direct call. Inner calls are
  summarised in the result (`calls`), not journaled one by one.
- **The ceiling on work moves.** One `execute_code` is one step of the tool
  loop, so `MAX_TOOL_STEPS` no longer bounds how many tools a turn runs; the
  call cap and the run's `RUN_BUDGET_MS` do.
- The gateway's own `/mcp` server lists `execute_code` too, over its other
  tools, when the key's access policy allows the plugin.

## Attempts, model health and slow models

What happened to one request is kept, and what happens across requests is measured.

- **The attempt trail.** Every model a combo tries — the one that answered included — is recorded in order with provider, account, outcome (`ok | failed | aborted | cooldown_skip`), status, a short error and its timing, and stored in `usageHistory.meta.routing.attempts` (at most 12, errors cut to 120 characters and scrubbed of credential-shaped strings by `redactSecrets`). A request whose attempts all failed is recorded too, as a `failed` row, but only for 429 and 5xx/408: a caller's own 400/401/403/404/422 is not a gateway outcome worth a never-pruned row. The Requests drawer reads this; rows from before it simply show the older counts. The free default (`kgw/kilo-auto/free`) is the last resort of the whole combo: while another candidate is waiting, a model out of accounts fails its attempt and the combo moves on (`holdFreeFallback`) — before, gpt-5.6-sol at its usage limit answered every turn through the free model and the nine models behind it in the column were never tried. When the last candidate runs out of accounts and the free default answers from inside its attempt, the attempt is recorded as `failed` (and counts against the model's health) and the free answer appears as its own row flagged `freeFallback` — before this, the combo saw a 200 and credited the model that had no account left.
- **Silence is a failure.** When a combo has another candidate waiting, the streaming handler waits for the first upstream chunk (`COMBO_FIRST_BYTE_BUDGET_MS`, 60s) before handing the response over as a success. Out of time it aborts the upstream and answers 504, which the combo treats like any other failed attempt and which cools the account. The last model of a combo and reasoning models keep today's patience: failing a model that thinks silently over to a worse one would trade a good answer for a bad one. `COMBO_TIME_BUDGET_MS` (150s) stops the loop starting new attempts; the first is always made. A first-chunk timeout does not rotate to the model's other accounts (they would wait the same budget again) and does not feed the model bench: it is the combo's own limit, not proof the model is sick.
- **Model health, measured.** `modelPerf` keeps per model and UTC hour how its attempts went and a TTFT histogram, written by one upsert per attempt (`waitUntil`) and pruned past the 7-day window. Reads are decay-weighted (2-day half-life) and cached for 60s per account, one read at a time, a failed read for 10s. The smart ranking blends this into `reliabilityScore`/`latencyScore` with the old constants as the prior (worth 5 observations), so an unmeasured model ranks as before; the first-byte budget of a historically slow model grows to its p95 + 10s, capped at 3x. Generation speed is measured too: when a combo stream ends, its completion tokens and the time after the first byte are added to the attempt's row (`genTokens`, `genMs`, an `outcome: "throughput"` datum that counts as no attempt), keyed by the model and size band the combo put on the body (`setPerfKey`). Once measured it is 40% of the latency score, so a model that starts fast but crawls no longer ranks as fast; the health panel shows it as tok/s.
  **The seams are process-wide on purpose.** `instrumentation.ts` installs the stats store and the two judges, and Next compiles it apart from the route handlers: each bundle has its own copy of `engine/host/*`. A module-level `let` filled by the bootstrap stayed null for every request — `modelPerf` had zero rows after hundreds of combo requests, so ranking, patience and hedging ran on priors alone, silently. The seams now live in `processSlot` (a `Symbol.for` slot on `globalThis`); `hostSlotAcrossBundles.test.ts` reloads the module to stand in for the second bundle.
- **Hedge: the next model starts before the silent one gives up.** A streaming combo request (`body.stream === true`, at least two models) whose current attempt has sent no first byte after `hedgeDelayMs` also starts the next candidate; the first to send a byte wins and the other is aborted. The delay is past the model's usual start — the larger of 2x its measured TTFT p50 and 1.5x its p95, kept between 5s and 30s (6s with fewer than 5 samples; 15s for a reasoning model). It used to be capped at 8s, which raced a model whose ordinary first byte takes ~10s on every call. A prompt above `COMBO_HEDGE_MAX_PROMPT_TOKENS` (default 32k, estimated at 4 chars per token) is never hedged: the second model reads it again, uncached, and that costs more than the seconds it might save. At most two attempts run at once, a hedge is never started once `COMBO_TIME_BUDGET_MS` is spent, and a failure that lands while the sibling is still running just waits for it. The first-byte budget that decides "silent" is no longer a flat 60s: a model measured fast gets `clamp(p95 * 3, 8s, base)`; a slow one keeps `p95 + 10s`; reasoning models and the last model keep today's long patience (`STREAM_FIRST_CHUNK_TIMEOUT_MS`), but their guard is armed inside a hedge so "answered" means "sent a byte", not "sent headers". The loser is stopped through an abort signal that rides on a per-attempt copy of the body (`setAttemptSignal`): `chatCore` turns it into a disconnect of that attempt's `streamController` (which aborts the upstream fetch), `awaitFirstChunk` stops waiting, and `handleSingleModelChat` returns without touching the account. A loser is recorded in the attempt trail as `aborted` and is **not** a failure: no penalty, no bench, no `modelPerf` datum, no account cooldown. A loser that answers after losing has its body cancelled. Cost: the loser has already been sent the whole prompt, so the provider may bill its input (read cold, since the cache belongs to the other model) even though it never produced a byte; the usage row only records the winner. That is why large prompts are not hedged. Off with `COMBO_HEDGE_ENABLED=false` for the process, or per combo with `comboStrategies[name].hedge: false`. A combo no longer sleeps between *different* models after a 5xx: the cooldown belongs to the account, not to the next candidate.
- **Size bands: "slow" depends on how much there is to read.** A prompt of `LARGE_PROMPT_TOKENS` (32k, estimated at 4 chars per token) or more is measured under its own `modelPerf` key, `model|large`, and every patience derived from measurements — the first-byte budget, the hedge delay, the smart ranking's latency — reads the band the current prompt falls in. Mixed together, a model that starts in 1s on small prompts got an 8s first-byte budget and was cut as "silent" while it was still reading 150k tokens. An unmeasured large band falls back to the base budget in the combo (patience, not the small band's haste) and to the model's other measurements in the ranking. No schema change: the band lives in the key, and the health panel folds both back into one row (`perfModelOf`).
- **Cache affinity.** On a large prompt, the model that last answered the same conversation goes first, provided it is still among this request's candidates and, in a smart combo, is in the column of the tier the request was classified into — the column is reordered, never widened. The smart candidate list also carries the "always considered" models (ranked inside the tier, with its tier tag) and other tiers' models as fallback; before that rule, a Complex turn answered by gpt-5.6-sol put sol at the head of the next, Simple, turn, and a 5.6-sol moved from the columns to "always considered" kept answering ahead of the gpt-6.1-sol that replaced it. The provider's prompt cache belongs to the model that read the prompt, so moving a 150k-token conversation to another model pays the whole prompt again, cold and slower. "The same conversation" is the client's session id when it sends one (`deriveRoutingSessionKey`) and otherwise `conversationPrefixKey`: a hash of the system and first user message, which every later turn repeats and which is what the provider caches. It rides the sticky store for 30 minutes under `<combo>#warm`; the adaptive rescue sticky, when present, wins.
- **Bench and penalty.** Three upstream-side failures (5xx/408, not 429/401, which are one account's quota or key) of one model within 15 minutes put the model in cooldown on every account for 10 minutes, never shortening a longer cooldown. Per combo, `comboStrategies[name].adaptive` also moves recently failing models later in the order (429 +3 places, other failures +1, capped at 10, fading one place every 2 minutes, a success pays one back) and keeps a conversation on the model that rescued it for 30 minutes. Both live in memory per process; on a serverless host each instance learns on its own, and the durable record is the attempt trail and `modelPerf`. The Combos page shows state and numbers and can reset all of it.

## Hot-path caches

Reads that every request repeats are memoised per process with `TtlMemo` (`src/lib/ttlMemo.ts`; engine code reaches it through `engine/host/cache.ts`): the API-key owner (10s), disabled models (30s), combos by name (15s), settings (15s) and the smart-routing inventory (10s). Three rules hold for all of them:

- **The key carries the tenant** (the API key is globally unique). The inventory cache was one module-level slot and served one account's models to another inside its TTL; it is per account now, as is the Jev tier cache.
- **Writes invalidate, and a read that raced the write cannot undo it.** A reader captures `memo.generation` before its SELECT and passes it to `set`; an invalidation bumps it, so the older row is dropped instead of cached for the whole TTL.
- **Another instance's write is seen within the TTL.** The one that matters is revocation: a revoked API key can still authenticate on the other instances for up to `KEY_OWNER_TTL_MS` (10s), which is why that TTL is short.

Durable-run text reaches a watcher in the same process through `runBus` (the worker pushes, no Neon read) and a watcher on another instance by polling the row: every 250ms while text is arriving, every 700ms after 5s without any. The worker's progress write is fire-and-forget (one in flight) so a slow database never stalls the provider stream.

## Lane entries: account and parameters

A smart combo lane is `overrides[need][tier]: string[]`; what an entry fixes beyond its model lives in `routing.entries[need][tier]`, index-aligned and present only where something is set. The same model may be listed once per account. The router expands such a model into one candidate per entry and attaches each entry's `{connectionId, params}` to the request (`engine/host/entryConfig`); the combo hands the nth attempt of a model its nth entry. `connectionId` is strict (`onlyConnectionId`: that account or the attempt fails, never another) and is checked against the owner when saved. `params` are values by path of the `modelparams` catalog, validated when saved and merged into the translated body — only when the target format is the catalog entry's API surface (`modelParams.surfaceMatches`). Design and decisions: `docs/superpowers/specs/2026-10-12-combo-entry-params-and-account-design.md`.

## System One on the public API

`POST /v1/decisions` (alias `/v1/systemone`, list at `GET /v1/decisions/models`) answers typed questions — `choice`, `noul` (yes/no probability; `boolean` is accepted as the gateway's name for it), `score` — about a piece of state, without generating text. It lives in `src/server/decisions/systemOne/`, apart from the Jev features: those keep calling `evaluateJev` for the platform's own decisions; this is the same contract opened to API clients.

- **One adapter per backend, one validator for all.** Each backend has its own dialect (HAL-X says `question`, AI SENSE wants object state and `{true,false}` criteria, BlockRun and SilvR use named questions, Gemini takes `input`), and every reply goes through `checkAnswers`: an answer outside the options asked, a missing question or a substituted model fails over instead of reaching the caller.
- **`auto` order:** Jev (`evaluateJev`, so the account's TypeSafe key, the Vercel AI Gateway or — when opted in — the free OpenCode Jev), then Cloudflare Clef, Gemini Decisions, BlockRun, Nutrient, SilvR, then the keyless HAL-X, AI SENSE and Tanod. Keys come from the account's provider connections; there is no separate decision key. OpenRouter, APINex and BeatAPI are reachable only by naming `<provider>/<model>`.
- **Keyless backends obey `systemOneFreeFallback`.** Off, they are left out of `auto` and a request naming one gets 403: the state is often a user's prompt, and those services have no account to bind it to.
- **A named model is answered by that model or not at all.** A 401/402/403/429 benches that account for that backend (in-process, per tenant) and the chain moves on.

Ported from freellmapi (2026-11-28), along with `/v1/completions` (legacy text completion over chat models, for editor ghost-text), `/v1/rerank` (Cohere, Jina AI, Voyage AI connections), `/v1/moderations` (OpenAI, Mistral, OpenRouter, NVIDIA) and a stateless MCP server at `/mcp` (`list_models`, `chat`, `web_search`, `decide`, all running as the key's account). `tests/unit/freellmapiPortLive.test.ts` (`LIVE_FREELLMAPI=1`) checks the keyless pieces against the real services.

## Compatibility

The public gateway protocols remain stable: OpenAI chat/Responses/embeddings, Anthropic, Gemini and SSE. Legacy provider aliases are resolved by the catalog. Schema changes are additive: `syncSchema()` adds missing tables, columns and indexes on boot. A destructive change is run by hand against the Neon branch and then reflected in `schema.ts` — Neon's branching covers the rollback case the old pre-schema backup existed for.
