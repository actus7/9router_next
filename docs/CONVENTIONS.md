# Convenções do projeto

Referenciado pelo `AGENTS.md` raiz (que preserva o bloco gerado pelo `next dev` — não editar aquele bloco).

## Tamanho de arquivo

- Alvo: 200-400 linhas por componente/módulo.
- Acima de ~600 linhas, decompor antes de adicionar mais lógica ao arquivo.
- Não é uma regra rígida para arquivos de dados/config gerados (ex.: `src/server/llm-gateway/engine/providers/registry/*`, `src/prisma/contract.d.ts`).

## Client components grandes (dashboard)

Para telas com muito estado interativo (`providers/[id]`, `basic-chat`, `usage/*`):

1. **Extrair hooks customizados por área de estado**, não deixar tudo em `useState` solto no componente. Um hook por domínio (ex.: `useProviderConnections`, `useProviderModels`), não um hook por `useState`.
2. **Extrair componentes de seção** que recebem o hook ou seus dados via props. O componente de página fica como orquestrador fino: monta os hooks, renderiza seções e modais compartilhados.
3. Não copiar o padrão do modelhub aqui — o `chat-page.tsx` de referência lá tem 3.764 linhas num componente só, sem hooks extraídos. É o exemplo do que não fazer.

## Organização de pastas

- `components/` e páginas do dashboard: feature-based (uma pasta por área: `providers/`, `basic-chat/`, `usage/`), não por tipo genérico (`containers/`, `presentational/`).
- Backend do gateway LLM: bounded context único em `src/server/llm-gateway/` (ver `ARCHITECTURE.md` para as regras de dependência entre `app/`, `server/llm-gateway` e `shared/llm-catalog`). Não espalhar lógica do gateway em `src/lib/utils`, `src/lib/services` etc.

## Testes

- Ficam em `tests/` (não colocados junto ao código-fonte) — convenção já estabelecida no projeto, mantida deliberadamente.
- Framework: Vitest (`npm run test`).

## shadcn/ui e Tailwind

- Tailwind v4 CSS-first: tema em `src/app/globals.css` via `@theme inline` + tokens OKLCH. Não criar `tailwind.config.js`.
- Componentes shadcn ficam em `src/components/ui/`; não duplicar um primitive existente — checar `components.json` → `aliases.ui` antes de gerar um novo.

## Dead code

- `no-unused-vars`/`noUnusedLocals` não estão ligados globalmente hoje (ver comentário em `eslint.config.mjs`). Isso significa que o TypeScript/IDE não bloqueia código morto automaticamente — ao tocar um arquivo, remover imports/variáveis/funções não usadas que você encontrar nele, mesmo que não sejam o foco da mudança.

## Settings sem UI — intencional vs. omissão

A linha única de `settings` tem chaves que nenhuma tela edita. Elas **não** são
todas o mesmo problema, e tratá-las como um bloco produz ou 9 controles inúteis
ou 9 omissões perpetuadas. A classificação:

**Env-only por decisão** (tuning ou dependência externa, não escolha de produto —
editar por `PATCH /api/settings` ou variável de ambiente):

- `observabilityMaxRecords`, `observabilityBatchSize`, `observabilityFlushIntervalMs`, `observabilityMaxJsonSize` — tuning do buffer de `requestDetails`. Só `enableObservability` tem UI, que é a escolha real.
- `headroomEnabled`, `headroomUrl`, `headroomCompressUserMessages` — dependem de um processo externo em `localhost:8787`.
- `pxpipeAutoInstall`, `pxpipeTimeoutMs` — tuning; o resto do pxpipe já tem UI.

**Roteamento inteligente — tuning do classificador sem UI (decisão de 2026-09-09)**

O combo `smart` guarda `classifier.confidenceThreshold`, `classifier.timeoutMs` e
`classifier.model` no `routing`. Os três saíram da tela
(`/dashboard/combos/[id]`) e só se editam por `PUT /api/combos/{id}`. Motivo:
são tuning que ninguém calibra sem telemetria, o servidor já os clampa contra
um default (`router.ts:71-73`), e `task.confidenceThreshold` nunca teve UI — a
tela agora é consistente com esse precedente em vez de expor três campos
numéricos ao lado do único controle que é escolha real, o switch
`classifier.enabled`. Valor diferente do default aparece como texto no card
"O que o sistema decide sozinho", para que uma config ajustada por API não fique
invisível.

Na mesma leva, `overrides.general.default` deixou de ser editável: era o mesmo
balde que o router já preenche a partir de `combo.models`
(`mergeLegacyModels`, `router.ts:207-208`), ou seja, dois editores para um
campo. `combo.models` é estritamente mais amplo — vale no need classificado
**e** no do endpoint — então ele sobreviveu como a lista "Sempre considerado" e
configs antigas são dobradas nele por `foldGeneralDefaultIntoGlobals`.

**Aguardando um segundo caso**: `tunnelProvider` só tem um provider implementado
(`cloudflare`); um seletor de um item é ruído. Adicionar quando houver o segundo.

**Tinha UI faltando, corrigido**: `freeFallbackEnabled` mudou *para onde o prompt
do usuário vai* quando as contas esgotam e não tinha controle nenhum. Hoje está
em `profile/sections/RoutingCard.tsx`.

A regra: uma chave sem UI **documentada como decisão** não é gap. O gap era não
saber a diferença.

**Molde, não configuração (decisão de 2026-09-29)**: `rtkEnabled`,
`cavemanEnabled`/`cavemanLevel`, `ponytailEnabled`/`ponytailLevel`, `neutralityEnabled`/`neutralityLevel`,
`synapseEnabled`/`synapseLevel`, `synapseLearningEnabled`, `pxpipeEnabled` e
`metaBreakEnabled` perderam a tela (a página "Economizador de Tokens" saiu).
Nenhuma requisição com origem conhecida as lê mais: a API usa o perfil da chave
(`apiKeys.profile`) e o chat usa `pluginSettings.abilities` da conversa. Elas
ficaram como o molde que uma chave nova copia e o padrão de uma conversa (ou
chave antiga, `profile` NULL) que nunca foi ajustada. Ver
`docs/superpowers/specs/2026-09-29-api-key-profiles-design.md`.

## Equipes: o que é da equipe, o que é de cada pessoa

Tenant é a organização; o espaço pessoal é uma organização com o id do usuário.
Ao escrever uma tabela nova, decida de quem é a linha **antes** de escrever a
query: dado da equipe filtra por `userId = ?` (tenant); dado de uma pessoa usa
`MEMBER_ROWS` e grava `ownerUserId` (o gate `tenantIsolation` aceita os dois).
Rota nova — leitura ou escrita — fica só para admin até dizer `{ minRole: "member" }`, e uma leitura aberta a membro não devolve segredo (o export do banco e `providerSpecificData` devolviam); tela
de gestão nova vai atrás de `withTenantPage(..., { minRole: "admin" })` ou
`<AdminOnly>`. Cache no navegador de dado pessoal é por `<tenant>:<membro>`,
nunca global. Detalhes e decisões:
`docs/superpowers/specs/2026-10-12-multi-tenant-orgs-design.md`.

**A tela de equipe saiu (2026-10-31).** `/dashboard/team`, o item "Team" da
sidebar e o "Manage team" do seletor de workspace foram removidos junto com
Cloud e CLI Tools. O modelo multi-tenant continua inteiro no backend — o
seletor ainda lista e troca de organização, `tenantRoute`/`MEMBER_ROWS`/
`accessScope` continuam valendo — mas criar organização, convidar membro,
aceitar convite e editar limites por organização/membro não tem mais tela;
acontece pelo Neon Auth e por `PUT /api/access`. Uma tela nova de gestão volta
atrás de `withTenantPage(..., { minRole: "admin" })`.

## Perfil da API key: um botão, duas abas (decisão de 2026-11-02)

Cada linha de chave em `/dashboard/endpoint` tem **Acesso** (teto: modelos e skills que a chave pode pedir, `accessPolicies`) e **Perfil** (o tratamento: `apiKeys.profile`). O Perfil abre um modal com as abas **Recursos** (economizadores de tokens + guardrail) e **Skills** (Agent Skills). Eram dois botões, "Habilidades" e "Skills", mas o tradutor de runtime reescreve o texto do DOM e "Skills" virava "Habilidades" em pt-BR: a linha mostrava dois botões iguais. Ao rotular algo, lembre que o literal em inglês passa pelo `pt-BR.json` mesmo sem `translate()`.

## Habilidades e skills do gateway vêm da origem da requisição

Mesmo princípio de "o caminho, não o corpo" abaixo. Quem abre o escopo do
`GatewayProfile` é quem sabe de onde a requisição veio: `gatewayRoute` para a
API (perfil da chave), `startDurableRun` para o chat (perfil da conversa). O
escopo do chat vence o da chave — o worker pode repassar uma chave da conta, e
ela não decide as habilidades de um turno de chat
(`sessionGatewayProfile.test.ts` segura isso). Um caminho novo que chame
`handleChat` em processo tem que abrir o próprio escopo; sem escopo, vale
`settings`, que é o comportamento antigo e não o da origem.

## Quem pediu uma escrita: o caminho, não o corpo

As três escritas governadas do harness — skill, memória e toggle de plugin —
decidiam entre "operador" e "agente" por um campo do corpo da requisição
(`initiator` / `source`). Nada corroborava, e no caso de skill o default era o
lado *sem* gate: `body.initiator === "agent" ? "agent" : "user"`. Ou seja, o
gate de aprovação estava a um executor esquecido de virar decoração — bastava
uma ferramenta nova espalhar os argumentos do modelo no corpo.

Hoje as duas origens chegam por caminhos diferentes e cada caminho responde por
si:

- skill: `PUT /api/harness/skills` é sempre do operador (o editor do
  dashboard); `PUT /api/harness/skills/agent` é sempre do agente. Ambos chamam
  `applySkillWrite(request, initiator)`.
- memória: `PUT` é do operador, `POST` é do agente e fixa `source: "agent"`.
- governança: `POST` é do agente e fixa `source: "agent"`.

Nenhum dos quatro handlers lê o campo do corpo. O modelo só alcança o harness
através dos nossos executores, então não consegue escolher o outro caminho — o
que um rótulo no corpo nunca garantiu. Um XSS no dashboard continua fora do
alcance deste gate, e sempre estará: ali o atacante é o próprio principal.

## Toda page carrega `<MetadataIsDynamic />`

O `generateMetadata` do root layout traduz o `<title>` a partir do cookie de
locale, porque o tradutor de runtime só reescreve o que está sob
`document.body` — a aba do navegador ficava em inglês. Isso torna a metadata de
**toda** rota dependente da requisição, e o Cache Components se recusa a inferir
que uma rota cuja *metadata sozinha* difere é intencional: normalmente é
descuido. Ele pede que a intenção seja renderizada na árvore.

Por isso `src/app/metadataIsDynamic.tsx` existe e por isso ele aparece em cada
`page.tsx`. Duas coisas que custaram medição e valem estar escritas:

- **Um marcador no layout não satisfaz a checagem.** Testado no 16.3.2 com uma
  rota descartável: com `<Suspense><connection /></Suspense>` no `RootShell` o
  insight continua idêntico; movido para a page, some. A doc do Next diz "on the
  page" e diz literalmente.
- **O insight dispara na navegação client, não no load direto.** `curl` da rota
  não reproduz e o console do dev server não imprime nada; ele aparece no
  overlay ao navegar de uma rota para outra. É por isso que ele passou
  despercebido até alguém clicar no menu.
- **`export const instant = false` isenta só o segmento que o exporta.** O do
  root layout nunca cobriu as rotas filhas — a doc do Next é explícita
  ("Descendant segments are still validated by the global default"). É a mesma
  suposição errada do item acima: uma declaração no layout não desce, e cada
  rota é validada por conta própria.

O `npm run build` passa sem o marcador — é validação de desenvolvimento, não
quebra produção. E uma page que esquecer o marcador não fica quebrada em
silêncio: o overlay nomeia a rota na próxima navegação até ela.

Duas pages ficam de fora, cada uma por um motivo:

- `src/app/page.tsx` só faz `redirect()` e nunca renderiza metadata.
- `src/app/callback/page.tsx` é `"use client"` — um Server Component não entra
  ali, e ela é alcançada por redirect externo (load direto), não por navegação.

## Nenhuma page espera dado acima do `<Suspense>`

Corolário do item acima: como o `instant = false` do root layout não desce,
toda rota tem que se defender sozinha. A forma é sempre a mesma — o componente
de página é **síncrono** e só monta a boundary; quem espera é o componente de
conteúdo abaixo dela:

```tsx
export default function Page({ params }: PageProps<"/rota/[x]">) {
  return (
    <>
      <Suspense fallback={<Spinner … />}><Conteudo params={params} /></Suspense>
      <MetadataIsDynamic />
    </>
  );
}
```

Isso vale para `await params`, `assertRequestRuntime()`, `withTenantPage()` e
qualquer leitura de banco — e `notFound()` / `redirect()` vão junto, para dentro
da boundary. O shell que sobra não é vazio: o chrome do `DashboardLayout`
(sidebar, header, título) prerenderiza e só a região de dados streama, que é
exatamente o que a doc do Next pede em "push the boundary as low as possible".

Cinco pages estavam com o `await` no topo — `cli-tools`, `cli-tools/[toolId]`
(removidas depois, em 2026-10-31), `endpoint`, `combos/[id]` e
`media-providers/[kind]/[id]` — e foram convertidas.
A varredura que mostra se alguma voltou a espetar um `await` acima da boundary é
direta: `await ` dentro do bloco `export default` de um `page.tsx`.

## O escopo de tenant não atravessa um `<Suspense>`

`withTenantPage` entra num `AsyncLocalStorage` pela duração do callback. O que o
callback **espera** está dentro; o que o React renderiza **depois** não está —
ele retoma um filho suspenso sob um snapshot de contexto capturado antes do
escopo existir. Então isto compila, passa no build e estoura
`TenantContextError` em toda visita:

```tsx
return withTenantPage(async () => <Suspense><LêTenant /></Suspense>);
```

O próprio `withTenantPage` documenta a mesma armadilha para `enterWith()`. O que
faltava estar escrito é que um `<Suspense>` entre o `run()` e a leitura a
reabre. A forma que funciona — a que `combos`, `providers`, `proxy-pools` e as
outras listagens já usam — põe o `withTenantPage` **dentro** do componente que
fica sob a boundary, onde o escopo cobre a leitura que precisa dele.

`/dashboard/media-providers/[kind]` foi assim desde `0b72819e` e ninguém tinha
aberto a rota. Nada na suíte notava: o tipo fecha, o build passa, e o erro só
existe em runtime. Hoje `tests/unit/tenantSuspenseScope.test.ts` recusa a forma
— falha nomeando o arquivo.

## Motor de decisão: heurística ou Jev

`settings.decisionEngine` escolhe quem toma as decisões pequenas da plataforma:
as heurísticas de sempre (padrão) ou o **Jev** (TypeSafe AI), um modelo que
responde perguntas tipadas — `boolean`, `choice`, `score` — com probabilidade
calibrada, e não gera texto. Cada uso tem sua flag (`jevSmartRouting`,
`jevMemoryReview`, `jevPluginSelection`, `jevWriteRisk`), editável no card
"Motor de decisão" do perfil.

Três regras que valem para todos os usos, e que um uso novo tem que seguir:

- **Jev nunca é a única resposta.** `evaluateJev` (`src/server/decisions/jev.ts`)
  não lança: sem chave, timeout, não-2xx ou formato desconhecido viram `null`,
  e o chamador segue com a heurística que já tinha. O Jev melhora uma decisão
  que já existia; nunca é o que faz uma requisição falhar.
- **A chave: TypeSafe direta ou a conexão `vercel-ai-gateway`, ambas pela
  tela.** O card "Motor de decisão" aceita uma chave emitida pela própria
  TypeSafe (console.typesafe.ai): ela é testada com uma chamada real antes de
  ser salva e fica na conta, criptografada (`decisionKeysRepo`, mesmo
  `CREDENTIAL_KEY` das credenciais). Com ela, o Jev vai direto a
  `api.typesafe.ai/v1/systemone` — outro dialeto: modelo `jev-latest` e a
  pergunta sim/não se chama `noul`, traduzidos em `src/server/decisions/jev.ts`.
  Sem ela, o Jev é chamado pela Vercel AI Gateway (`POST
  https://ai-gateway.vercel.sh/v1/evaluate`, modelo `typesafe-ai/jev`) com a
  conexão da conta, criada pelo mesmo validate-then-create da tela de
  providers. A chave é por conta, como toda credencial (decisão de
  2026-10-11) — com uma exceção que o código já tinha e este texto negava:
  `AI_GATEWAY_API_KEY` no ambiente vence a conexão da conta (`getJevApiKey`).
- **Reserva grátis, opt-in (2026-11-28).** Com `systemOneFreeFallback` ligado
  (switch "System One grátis como reserva" no mesmo card), uma conta sem chave
  — ou cujo Jev falhou — pergunta a serviços System One sem conta, nesta ordem:
  o próprio Jev pela OpenCode (`jev-1.13-free` em
  `opencode.ai/zen/v1/systemone`, `Bearer public`; respondeu ao vivo com
  `billing_source: free`), HAL-X (THX-01) e AI SENSE (clef) — os dois últimos
  são outros modelos, não o Jev. Desligado por padrão porque o `state` julgado
  costuma ser o prompt do usuário, e ele vai a terceiros sem conta. Só vale
  para o Jev: um modelo System One escolhido pelo nome nunca é respondido por
  outro.
- **Jev não aprova nada.** O `score` de risco das escritas pendentes
  (`queuePendingWrite`) é gravado ao lado da escrita e mostrado ao operador;
  nada o lê para decidir. O gate de aprovação continua do operador.

Onde cada uso mora:

| Flag | Onde | Substitui |
|---|---|---|
| `jevSmartRouting` | `llm-gateway/application/routingClassifier.ts` → `resolveSmartRouting` | o classificador LLM, quando a confiança do Jev passa o `confidenceThreshold` |
| `jevMemoryReview` | `harness/learning/postTurnReview.ts` | as regex de "remember/lembre-se" |
| `jevPluginSelection` | `harness/tools/toolSelection.ts`, chamado pelo worker de `durableRun` | mandar todas as `tools` da conversa (só remove com p < 0.1) |
| `jevWriteRisk` | `harness/governance/queuePendingWrite.ts` | nada — é informação nova na fila de aprovação |
| `jevSynapse` | `server/synapse/loop.ts` (Synapse Loop) | similaridade de tokens (equivalência); na estabilidade o Jev só **acrescenta** cautela — o "não" da heurística é final |

**Decisão de 2026-09-28:** com o motor em `jev`, todo uso vem ligado por padrão
(inclusive `jevPluginSelection`, que antes vinha desligado); os switches existem
só para desligar um uso. O Synapse Loop está em
`docs/superpowers/specs/2026-09-28-synapse-loop-design.md`.

O classificador do roteamento inteligente existia em dois arquivos quase
iguais (`smartRoutingClassifier.ts` e `routingClassifier.ts`); ligar o Jev
num só deixaria metade dos endpoints sem ele. Hoje todos passam por
`smartRoutingClassifiers(request, apiKey, handleSingleModelChat)`.

**Revisão de 2026-10-06:** `classifier.model` voltou à tela (seletor ao lado do switch "Desempate com IA", que só aparece com o desempate ligado). Qual modelo julga os prompts do usuário é escolha, não tuning. `confidenceThreshold` e `timeoutMs` continuam só por API. Descrições longas dessa tela ficam atrás de um "i" (`InfoButton`).

**As quatro colunas valem para todo tipo de pedido (decisão de 2026-10-11).** A
tela grava as colunas em `overrides.general`, mas um pedido classificado com
outro tipo — `tool_use`, que é quase todo tráfego de agente — procurava
`overrides.tool_use`, não achava nada e caía direto na lista "Sempre
considerado" na ordem em que foi salva. O nível virava rótulo: um modelo
*flash* atendia pedidos marcados "Complexo". Hoje um tipo sem coluna própria usa
a coluna geral do mesmo nível (`rankSmartProfiles`), e `isEligible` continua
tirando dela o que não serve ao tipo (sem tool calling, sem visão…).

## Combo smart: "todos os modelos" ou "só os que eu escolher" (decisão de 2026-10-29)

Até aqui, o que se fixava num combo smart (`combo.models`, as colunas, as listas
por tipo) era só **prioridade**: `rankSmartProfiles` sempre completava a fila
com todo o inventário elegível. Não havia como dizer "roteie só entre estes".

`routing.modelScope: "selected"` faz de `combo.models` o conjunto do combo
(`routableProfiles`, `router.ts`). Valem também os modelos fixados em qualquer
lugar da tela (colunas e "Por tipo de pedido"), e é assim que um pedido de
imagem ou de visão que o conjunto não atende ainda acha modelo. Sem nenhum, a
resposta é erro, nunca o inventário. O "Sugerir com IA" recebe o conjunto e
distribui só ele (os percentis passam a ser do conjunto), e o seletor das
colunas só oferece o conjunto.

`routing.freeFallback: false` tira o grátis do Kilo deste combo: ele sai dos
candidatos (a menos que tenha sido fixado à mão), não entra na frente de
pedidos com `tools` e fica retido em toda tentativa, inclusive a última.
O switch global `freeFallbackEnabled` continua valendo: o combo só restringe.
Configs antigas não têm nenhuma das duas chaves e se comportam como antes.

## "Sugerir modelos com IA": Jev decide, as regras limitam (revisão de 2026-10-12)

Quem decide as lanes é uma **cadeia**: Jev (flag `jevSuggestRouting`) → um modelo
de chat da conta (`chooseLaneClassifier`: o de melhor nota Standard do
inventário) → as regras (`assignLanes`). Cada lote de 8 modelos canônicos cai
no primeiro decisor que responde; um decisor que falha uma vez não é perguntado
de novo na rodada (uma chave morta custaria um timeout por lote). Quem nenhum
respondeu fica com as lanes das regras — o resultado nunca é pior que o de
antes. O payload do `done` traz `decision: {jev, llm, rules}` e cada perfil traz
`laneSource`.

O que impede de repetir o erro de 2026-10-03 (o classificador LLM contradizia as
medições, pondo Gemini 3.1 Pro em Simples): as regras rodam **primeiro** e
limitam o decisor.

- O decisor só é perguntado sobre `allowedLanes`: as lanes das regras mais uma
  folga de 0,15 nos limiares. As **regras de papel** nunca afrouxam — flagship
  fora de Simples, variante pequena fora de Raciocínio, geração antiga já
  removida (`dropSuperseded`).
- Ele recebe os números do AA **e** onde eles caem no inventário (quartis), e
  responde 0..1 por lane. Pertence à lane com ≥ `max(0,25; 0,4 × a melhor resposta daquela lane)` — o Jev responde cada lane como um sim/não independente e é calibrado diferente por pergunta (medido ao vivo: o modelo de topo tirou 0,31 em Raciocínio e 0,87 em Complexo), então um corte fixo desloca lanes inteiras; a nota Balanced é metade
  veredicto, metade medição. `laneQuality` (o preset "Maior qualidade") continua
  só medido.
- Um veredicto que rejeita todas as lanes de um modelo o deixa onde as regras o
  puseram.

O resto desta seção, da decisão de 2026-10-03, continua valendo para as regras
(que são o limite e o último recurso) e está abaixo como foi escrito.


Antes desta revisão, as quatro lanes do combo smart vinham só de `assignLanes`
(`smart-routing/laneAssignment.ts`), uma função pura sobre o snapshot do
Artificial Analysis. Não há LLM, Jev, web research nem cache nesse caminho.
Antes havia os quatro: um LLM escolhia **uma** lane por modelo, com os números
do AA só como texto no prompt, e o Jev ainda sobrescrevia. O resultado
contradizia as medições — Gemini 3.1 Pro em Simples, MiMo V2.5 acima da V2.6,
um palpite de 80% pelo nome passando à frente de modelo medido. O web research
era uma busca única com 60 nomes que não informava nenhum modelo.

O que a regra garante, e os testes em `laneAssignment.test.ts` seguram com
números reais do snapshot:

- **Medido vence palpite.** Sem AA, o modelo herda de um irmão medido da mesma
  família (×0,9) ou cai na heurística de nome com desconto de 0,6.
- **Geração nova substitui a antiga** da mesma família e tamanho quando mede
  pelo menos igual (`modelIdentity.ts`: `mimo pro` 2.6 tira a 2.5; `flash`
  nunca tira `pro`).
- **Um modelo pode ocupar várias lanes**; elegibilidade é por percentil dentro
  do inventário da conta.
- **O nome diz o papel na família.** Variante pequena (flash, mini, lite,
  luna…) nunca entra em Raciocínio, por melhor que meça — o AA dá ao GLM 5.3
  Flash intel 41,8, perto do GLM-5.3, e ainda assim ninguém o arruma ali.
  Modelo com nome de topo de família (pro, max, opus, sol…) nunca entra em
  Simples, mesmo fraco ou barato.
- **No máximo 2 cópias do mesmo modelo por lane** (principal + fallback em
  outro provider), aplicado no board (`suggestionLanes`).
- **Casamento com o AA usa o slug sem sufixo** como configuração padrão do
  modelo. A preferência antiga pela linha *non-reasoning* colocava o GPT-5.6
  Luna com intel 15,5 em vez de 37,3.

O LLM só voltaria a fazer sentido para **resolver nomes** que não casam com o
AA (cerca de 44% do inventário em 2026-10) — nunca para escolher a lane.

## Definição de pronto

Antes de reportar qualquer tarefa como concluída, rodar `npm run check` (lint + contract:check + build + typecheck + test:coverage + check:static-routes + git diff --check) e confirmar que sai verde.

**A ordem não é arbitrária: `build` tem que vir antes de `typecheck`.** O Next gera
`RouteContext` e `PageProps` como tipos globais em `.next/types`, que o
`tsconfig.json` inclui, e é o `next build` que os escreve. Com `typecheck` antes,
um checkout limpo — sem `.next` — falha com ~25 erros `TS2304: Cannot find name
'RouteContext'`. Localmente isso passava despercebido porque um `next dev`
anterior já tinha deixado os tipos no disco; no CI, que sempre começa limpo,
o `check` falhava sempre. `next typegen` existe mas não produziu os diretórios
que o `tsconfig` inclui nesta versão. Para mudanças em `server/llm-gateway`, `shared/llm-catalog` ou `app/api`, isso já roda automaticamente via o hook em `.claude/settings.json`.

Ao corrigir um bug: escreva um teste que reproduza o bug primeiro, confirme que ele falha pelo motivo esperado, e só então corrija a implementação — sem editar o teste.

## Verificação ao vivo das runs duráveis

`tests/unit/durableRunLive.test.ts` é o único teste que toca o banco real e um
provider real. Fica pulado por padrão — gasta cota e precisa de `DATABASE_URL` —
e existe porque o resto da suíte mocka pelo menos uma ponta, que foi como o
fluxo de runs duráveis chegou quebrado ao usuário duas vezes: cada peça estava
provada contra um stub.

```bash
NODE_OPTIONS="-r dotenv/config" DOTENV_CONFIG_PATH=.env \
  LIVE_RUN=1 \
  LIVE_RUN_USER=<uuid da conta> \
  LIVE_RUN_MODEL=<modelo> \
  LIVE_RUN_KEY=<api key da conta> \
  npx vitest run tests/unit/durableRunLive.test.ts
```

**O gateway rodando, de ponta a ponta.** `tests/unit/gatewayDockerLive.test.ts`
manda dois pedidos reais por HTTP ao gateway que está no ar (o container
Docker por padrão) através de um combo inteligente — um curto e um de ~40 mil
tokens — e depois lê o banco: o texto chegou ao cliente pelos deltas do stream,
o roteamento foi decidido (pelo Jev, quando o motor da conta é Jev), a decisão
sobrevive ao truncamento de um prompt grande, e `modelPerf` ganhou a tentativa,
a velocidade de geração e a faixa `|large`. Cria uma chave de API descartável
na conta e a revoga no fim. Foi ele que achou, numa só rodada, as medições que
nunca eram gravadas, a decisão de roteamento truncada e a resposta do Codex
registrada como vazia — tudo com a suíte unitária verde.

```bash
NODE_OPTIONS="-r dotenv/config" DOTENV_CONFIG_PATH=.env LIVE_DOCKER=1 \
  npx vitest run tests/unit/gatewayDockerLive.test.ts
```

`LIVE_RUN_KEY` é necessário quando a conta tem `requireApiKey` ligado, e tem que
ser uma chave **da mesma conta**: o worker só repassa uma que consiga provar que
o chamador possui. Sem ela a run settla como `failed: Missing API key`, que é o
gate funcionando, não uma quebra.

## Erros conhecidos

**`npm ci` falha no CI com "Missing: ... from lock file".** O workflow já
explica a forma do problema — o npm no Windows nunca instala os pacotes
específicos de plataforma, então nunca valida aquela subárvore e dá o lockfile
como em dia, enquanto o `npm ci` no Linux valida a árvore inteira e recusa. O
que faltava é a receita, porque a correção óbvia não funciona:

```bash
# NÃO resolve. Produz zero diff, no Windows e no Linux.
npm install --package-lock-only --include=optional
```

O npm 11 considera o lockfile completo sem essas entradas e se recusa a
escrevê-las, mas o `npm ci` dele — que é o que o workflow instala — exige.
Quem escreve as entradas é o npm 10:

```bash
npx -y npm@10.9.2 install --package-lock-only --include=optional
npx -y npm@10.9.2 ci --dry-run --include=optional   # confirma antes de commitar
```

Confira que o resultado é aditivo comparando os dois lockfiles campo a campo
(versões alteradas, entradas removidas), nunca pelo tamanho do diff — 400
linhas novas de dependência opcional são benignas, uma versão alterada não é.

O commit `e3965291` atribui isso a uma diferença de versão entre o npm local e
"o npm que vem com o Node 22" no CI. Está errado: o workflow instala `npm@11`
explicitamente. A diferença é entre o que o npm 11 *escreve* e o que ele
*valida*, e o npm 10 é a ferramenta que fecha essa lacuna.

**O `next dev` responde 404 em todas as rotas.** Sintoma observado depois de
rodar `npm run check` com o dev server no ar. A suspeita registrada era que o
`next build` do check escreve um `.next` de produção por cima do que o
`next dev` mantém ali.

**Isso não se reproduziu quando foi medido (2026-09-10).** Com um único
`next dev` na porta 3000, um `npm run build` completo por cima dele: o dev
continuou respondendo 200. O que de fato produziu os 404 foi outra coisa —
**dev servers acumulados**. O `next dev` não falha quando a porta está ocupada,
ele avisa e sobe na próxima livre:

```
⚠ Port 3000 is in use by process 42088, using available port 3001 instead.
```

Então cada tentativa de "reiniciar" deixa o processo velho na 3000 e coloca o
novo na 3001, 3002… O navegador continua apontando para a 3000 e recebe as
respostas do servidor antigo, num estado que não corresponde mais ao código —
inclusive 404 em tudo. Reiniciar parece não resolver porque o que responde
nunca foi reiniciado.

Diagnóstico antes de qualquer outra coisa: **veja quem está na porta.**

```bash
netstat -ano | grep ":300[0-9].*LISTENING"   # um PID por porta
taskkill //PID <pid> //F                      # mate o que está na 3000
npm run dev                                   # confirme "Local: http://localhost:3000"
```

Se a linha `Local:` do dev server não disser 3000, você está testando um
servidor diferente do que o navegador está lendo.

`NEXT_DIST_DIR=.next-check` **não** resolve — o ESLint passa a varrer o
diretório novo e o passo de lint falha com centenas de erros no output do build.

**O `typecheck` falha em `.next/dev/types/validator.ts` com o dev server no ar.**
Erros de sintaxe (`TS1005`, `TS1002 Unterminated string literal`) num arquivo que
ninguém escreveu à mão: o `next build` do check e o `next dev` geram tipos ao
mesmo tempo e o arquivo sai com linhas entrelaçadas — `const handler = {} as
typeof import("…/route") type __Unused = __Check` numa linha só. Não é o código
da mudança, e rodar o check de novo não limpa, porque o build de produção escreve
`.next/types` e nunca reescreve `.next/dev/types`. `rm -rf .next/dev/types` antes
do check resolve; o dev server regenera.

## O que pertence à conversa e o que pertence à conta

Uma "sessão" é uma conversa. A regra que faltava estar escrita:

**Da conversa** (vive em `ChatSession`, sincroniza, segue o usuário entre
dispositivos): `systemPrompt`, `temperature`, `reasoningEffort`, `mode`,
`agentPresetId`, `pluginOverrides`, `skillOverrides`, `pluginSettings`,
`mcpServers`, e as mensagens.

Os três primeiros eram estado de página numa chave única de `localStorage`,
ao lado — no mesmo diálogo — de configurações que já eram por conversa. Subir
o esforço numa conversa subia em todas, e nada disso sobrevivia a uma troca de
navegador. Configs antigas são dobradas na conversa aberta na hidratação.

**Da conta** (compartilhado por todas as conversas, de propósito): a memória do
agente e do usuário, o catálogo de skills, a composição de plugins e a config
de aprendizado. A memória é o ponto do produto — é o que deixa o assistente
lembrar do usuário de uma conversa para outra. A UI diz isso em texto, porque
o contexto visual sugeria o contrário.

**Deste navegador, nunca sincronizado**: rascunhos e anexos não enviados
(`useSessionDrafts`), chaveados por conversa. Não entram em `ChatSession` de
propósito: sincronizá-los mexeria no `updatedAt`, que é o que decide
precedência de sync.

**Da página, e corretamente**: `isSending` — o cliente roda um envio por vez.
Mas nenhum controle de conversa deve lê-lo: eles leem `isBusy`
(`isSending && sendingSessionId === activeSessionId`). Ler `isSending` direto
punha "Parar" em toda conversa, e pará-la numa conversa parada matava o run de
outra.

## O gate de capacidade é do servidor

Duas perguntas diferentes, e só uma tinha resposta no servidor:

- **quem pediu?** (operador ou agente) — resolvido pelo caminho, nunca pelo
  corpo, com teste de regressão (`memoryRoute.test.ts`). Ver a seção acima.
- **esta conversa pode?** (o plugin está ligado) — não existia fora do browser.
  `serverToolLoop` derivava as ferramentas permitidas do `body.tools` que o
  cliente postou, então qualquer coisa capaz de postar um run escrevia na
  memória compartilhada da conta com o plugin desligado.

`sessionHasPlugin` resolve a segunda a partir da conversa persistida e da
composição de plugins da conta — mesmo padrão do alvo MCP, que nunca vem do
chamador. Aplicado no executor do worker e nas rotas `POST /api/harness/memory`
e `/api/harness/governance`. Teste: `serverPluginGate.test.ts`.
