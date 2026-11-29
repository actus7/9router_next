import { z } from "zod";

import { getProviderCredentials } from "@/server/llm-gateway/auth/accountSelection";

// `POST /v1/rerank` (Cohere/Jina shape) and `POST /v1/moderations` (OpenAI
// shape), ported from freellmapi. Neither has a catalog of its own: each walks
// the account's connections of the providers that serve the endpoint, in
// order, and the first success answers. A caller can pin a provider with a
// `<provider>/<model>` model id.

interface Upstream {
  provider: string;
  url: string;
  defaultModel: string;
  body: (model: string, input: Record<string, unknown>) => Record<string, unknown>;
  normalize: (data: Record<string, unknown>) => Record<string, unknown>;
}

const MAX_ACCOUNTS_PER_PROVIDER = 5;
const TIMEOUT_MS = 30_000;

type Results = Array<{ index?: unknown; relevance_score?: unknown }>;
const rerankResults = (rows: unknown) =>
  (Array.isArray(rows) ? (rows as Results) : [])
    .filter((r) => typeof r.index === "number" && typeof r.relevance_score === "number")
    .map((r) => ({ index: r.index as number, relevance_score: r.relevance_score as number }));

const RERANK: Upstream[] = [
  {
    provider: "cohere",
    url: "https://api.cohere.com/v2/rerank",
    defaultModel: "rerank-v3.5",
    body: (model, i) => ({ model, query: i.query, documents: i.documents, ...(i.top_n ? { top_n: i.top_n } : {}) }),
    normalize: (d) => ({ results: rerankResults(d.results) }),
  },
  {
    provider: "jina-ai",
    url: "https://api.jina.ai/v1/rerank",
    defaultModel: "jina-reranker-v2-base-multilingual",
    body: (model, i) => ({ model, query: i.query, documents: i.documents, ...(i.top_n ? { top_n: i.top_n } : {}) }),
    normalize: (d) => ({ results: rerankResults(d.results) }),
  },
  {
    provider: "voyage-ai",
    url: "https://api.voyageai.com/v1/rerank",
    defaultModel: "rerank-2.5",
    body: (model, i) => ({ model, query: i.query, documents: i.documents, ...(i.top_n ? { top_k: i.top_n } : {}) }),
    normalize: (d) => ({ results: rerankResults(d.data) }),
  },
];

const passModeration = (d: Record<string, unknown>) => ({ id: d.id, results: d.results });
const MODERATION: Upstream[] = [
  { provider: "openai", url: "https://api.openai.com/v1/moderations", defaultModel: "omni-moderation-latest", body: (model, i) => ({ model, input: i.input }), normalize: passModeration },
  { provider: "mistral", url: "https://api.mistral.ai/v1/moderations", defaultModel: "mistral-moderation-latest", body: (model, i) => ({ model, input: i.input }), normalize: passModeration },
  { provider: "openrouter", url: "https://openrouter.ai/api/v1/moderations", defaultModel: "omni-moderation-latest", body: (model, i) => ({ model, input: i.input }), normalize: passModeration },
  { provider: "nvidia", url: "https://integrate.api.nvidia.com/v1/moderations", defaultModel: "nvidia/llama-3.1-nemoguard-8b-content-safety", body: (model, i) => ({ model, input: i.input }), normalize: passModeration },
];

const rerankBody = z.object({
  model: z.string().min(1).max(200).optional(),
  query: z.string().min(1).max(20_000),
  documents: z.array(z.union([z.string(), z.object({ text: z.string() })])).min(1).max(1_000),
  top_n: z.number().int().positive().optional(),
  return_documents: z.boolean().optional(),
});

const moderationBody = z.object({
  model: z.string().min(1).max(200).optional(),
  input: z.union([z.string().min(1), z.array(z.unknown()).min(1).max(256)]),
});

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const errorResponse = (message: string, status: number) =>
  jsonResponse({ error: { message, type: status >= 500 ? "api_error" : "invalid_request_error" } }, status);

/** `<provider>/<model>` pins one provider; a bare id is tried as the model on every provider. */
function plan(upstreams: Upstream[], model: string | undefined): Array<{ upstream: Upstream; model: string }> {
  const pinned = model ? upstreams.find((u) => model.startsWith(`${u.provider}/`)) : undefined;
  if (pinned) return [{ upstream: pinned, model: (model as string).slice(pinned.provider.length + 1) }];
  return upstreams.map((upstream) => ({ upstream, model: model ?? upstream.defaultModel }));
}

type Outcome = { ok: true; provider: string; model: string; data: Record<string, unknown> } | { ok: false; failures: string[] };

async function firstSuccess(upstreams: Upstream[], model: string | undefined, input: Record<string, unknown>, signal: AbortSignal): Promise<Outcome> {
  const failures: string[] = [];
  for (const { upstream, model: upstreamModel } of plan(upstreams, model)) {
    const excluded = new Set<string>();
    for (let attempt = 0; attempt < MAX_ACCOUNTS_PER_PROVIDER; attempt++) {
      const credentials = await getProviderCredentials(upstream.provider, excluded).catch(() => null);
      const apiKey = credentials && !credentials.allRateLimited ? (credentials.apiKey as string | undefined) : undefined;
      if (!credentials?.connectionId || !apiKey) break;
      excluded.add(String(credentials.connectionId));
      const response = await fetch(upstream.url, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify(upstream.body(upstreamModel, input)),
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
      }).catch((error: Error) => error);
      if (response instanceof Error) {
        failures.push(`${upstream.provider}: ${response.name}`);
        continue;
      }
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        failures.push(`${upstream.provider}: HTTP ${response.status}`);
        // A 4xx other than auth/quota is this request's fault, not the account's: stop retrying that provider.
        if (response.status === 400 || response.status === 404 || response.status === 422) break;
        continue;
      }
      const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      if (data) return { ok: true, provider: upstream.provider, model: upstreamModel, data: upstream.normalize(data) };
      failures.push(`${upstream.provider}: non-JSON body`);
    }
  }
  return { ok: false, failures };
}

export async function handleRerank(request: Request): Promise<Response> {
  const parsed = rerankBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return errorResponse(`Invalid rerank request: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`, 400);
  const documents = parsed.data.documents.map((d) => (typeof d === "string" ? d : d.text));
  const outcome = await firstSuccess(RERANK, parsed.data.model, { ...parsed.data, documents }, request.signal);
  if (!outcome.ok) {
    return errorResponse(outcome.failures.length ? `No rerank provider answered (${outcome.failures.join(", ")})` : "No rerank provider connected: add Cohere, Jina AI or Voyage AI", 503);
  }
  const results = (outcome.data.results as Array<{ index: number; relevance_score: number }>).map((r) => ({
    ...r,
    ...(parsed.data.return_documents ? { document: { text: documents[r.index] } } : {}),
  }));
  return jsonResponse({ id: crypto.randomUUID(), model: `${outcome.provider}/${outcome.model}`, results });
}

export async function handleModerations(request: Request): Promise<Response> {
  const parsed = moderationBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return errorResponse(`Invalid moderation request: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`, 400);
  const outcome = await firstSuccess(MODERATION, parsed.data.model, parsed.data, request.signal);
  if (!outcome.ok) {
    return errorResponse(outcome.failures.length ? `No moderation provider answered (${outcome.failures.join(", ")})` : "No moderation provider connected: add OpenAI, Mistral, OpenRouter or NVIDIA", 503);
  }
  return jsonResponse({ ...outcome.data, model: `${outcome.provider}/${outcome.model}` });
}
