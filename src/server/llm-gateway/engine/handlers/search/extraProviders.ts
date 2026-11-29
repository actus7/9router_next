/**
 * Search providers ported from freellmapi (2026-11-28): Parallel, Keenable,
 * SerpSearch, Outcrawl and TinyFish. Each one is a builder (request) plus a
 * normalizer (response), merged into the maps in `callers.ts` and
 * `normalizers.ts`. Wire shapes checked against freellmapi's
 * server/src/services/search.ts and, for the two keyless ones, live.
 */

import { randomUUID } from "node:crypto";

type Built = { url: string; init: RequestInit };
type Params = { query: string; searchType: string; maxResults: number; token?: string };
type Config = { baseUrl: string; [key: string]: unknown };
type Row = Record<string, unknown>;

const JSON_HEADERS = { "Content-Type": "application/json", Accept: "application/json" };
// Keenable identifies keyless callers by app name and answers 400 without it.
const KEENABLE_APP_TITLE = "ModelHub";
// Parallel's anonymous Search MCP groups calls by session; one per process.
const PARALLEL_SESSION_ID = `modelhub-${randomUUID()}`;
const PARALLEL_MCP_URL = "https://search.parallel.ai/mcp";

const str = (value: unknown): string => (typeof value === "string" ? value : "");
const base = (config: Config): string => config.baseUrl.replace(/\/+$/, "");
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.filter((r): r is Row => !!r && typeof r === "object") : []);

// ── Builders ────────────────────────────────────────────────────────────

/** Keyless: anonymous Search MCP (JSON-RPC). With a key: the REST Search API. */
function buildParallel(config: Config, params: Params): Built {
  const args = { objective: params.query, search_queries: [params.query] };
  if (!params.token) {
    return {
      url: PARALLEL_MCP_URL,
      init: {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "web_search", arguments: { ...args, session_id: PARALLEL_SESSION_ID } },
        }),
      },
    };
  }
  return {
    url: `${base(config)}/search`,
    init: {
      method: "POST",
      headers: { ...JSON_HEADERS, "x-api-key": params.token },
      body: JSON.stringify({ ...args, mode: "fast", advanced_settings: { max_results: params.maxResults } }),
    },
  };
}

/** Keyless: /search/public with the app title. With a key: /search. */
function buildKeenable(config: Config, params: Params): Built {
  return {
    url: `${base(config)}/search${params.token ? "" : "/public"}`,
    init: {
      method: "POST",
      headers: {
        ...JSON_HEADERS,
        "X-Keenable-Title": KEENABLE_APP_TITLE,
        ...(params.token ? { "X-API-Key": params.token } : {}),
      },
      body: JSON.stringify({ query: params.query, max_results: params.maxResults }),
    },
  };
}

function buildSerpSearch(config: Config, params: Params): Built {
  const qp = new URLSearchParams({ query: params.query });
  return {
    url: `${base(config)}/${params.searchType === "news" ? "news" : "search"}?${qp}`,
    init: { method: "GET", headers: { Accept: "application/json", Authorization: `Bearer ${params.token ?? ""}` } },
  };
}

/** Outcrawl has no news vertical: a news search runs as a web search. */
function buildOutcrawl(config: Config, params: Params): Built {
  return {
    url: `${base(config)}/search`,
    init: {
      method: "POST",
      headers: { ...JSON_HEADERS, Authorization: `Bearer ${params.token ?? ""}` },
      body: JSON.stringify({ query: params.query, limit: params.maxResults }),
    },
  };
}

/** TinyFish takes no result count; the list is cut to maxResults by the caller. */
function buildTinyFish(config: Config, params: Params): Built {
  const qp = new URLSearchParams({ query: params.query, domain_type: params.searchType === "news" ? "news" : "web" });
  return {
    url: `${base(config)}/?${qp}`,
    init: { method: "GET", headers: { Accept: "application/json", "X-API-Key": params.token ?? "" } },
  };
}

export const EXTRA_BUILDERS: Record<string, (config: Config, params: Params) => Built> = {
  parallel: buildParallel,
  keenable: buildKeenable,
  serpsearch: buildSerpSearch,
  outcrawl: buildOutcrawl,
  tinyfish: buildTinyFish,
};

// ── Normalizers ─────────────────────────────────────────────────────────

type Hit = { title: string; url: string; snippet: string; published_at?: unknown };
type MakeResult = (providerId: string, item: Row, idx: number, now: string) => Row;
type Normalized = { results: Row[]; totalResults: number | null };

/** The anonymous MCP wraps the REST-shaped payload as JSON text in a tool result. */
function unwrapParallelMcp(data: Row): Row {
  if (!("jsonrpc" in data)) return data;
  const result = data.result as { isError?: boolean; content?: Array<{ type?: string; text?: unknown }> } | undefined;
  const text = (result?.content ?? []).find((c) => c?.type === "text" && typeof c.text === "string")?.text as string | undefined;
  const failure = typeof (data.error as Row | undefined)?.message === "string" ? (data.error as Row).message : result?.isError ? text ?? "tool error" : null;
  if (failure !== null) throw new Error(`parallel MCP: ${String(failure).slice(0, 200)}`);
  if (!text) throw new Error("parallel MCP returned no text content");
  return JSON.parse(text) as Row;
}

function hitsFor(providerId: string, data: Row, searchType: string): Hit[] {
  switch (providerId) {
    case "parallel":
      return rows(unwrapParallelMcp(data).results).map((r) => ({
        title: str(r.title) || str(r.url),
        url: str(r.url),
        snippet: Array.isArray(r.excerpts) ? r.excerpts.filter((e) => typeof e === "string").join(" … ") : "",
        published_at: r.publish_date,
      }));
    case "keenable":
      return rows(data.results).map((r) => ({ title: str(r.title) || str(r.url), url: str(r.url), snippet: str(r.snippet) || str(r.description) }));
    case "serpsearch": {
      // News answers a list of groups, each with its own articles.
      const list = searchType === "news" && Array.isArray(data) ? rows(data).flatMap((g) => rows(g.articles)) : rows(data.organic_results);
      return list.map((r) => ({ title: str(r.title), url: str(r.url), snippet: str(r.description) }));
    }
    case "outcrawl":
      return rows(data.hits).map((r) => ({ title: str(r.title) || str(r.url), url: str(r.url), snippet: str(r.snippet) }));
    case "tinyfish":
      return rows(data.results).map((r) => ({ title: str(r.title) || str(r.url), url: str(r.url), snippet: str(r.snippet) }));
    default:
      return [];
  }
}

export function makeExtraNormalizers(makeResult: MakeResult): Record<string, (data: Row, query: string, searchType: string) => Normalized> {
  const normalize = (providerId: string) => (data: Row, _query: string, searchType: string): Normalized => {
    const now = new Date().toISOString();
    const results = hitsFor(providerId, data, searchType)
      .filter((hit) => /^https?:\/\//.test(hit.url))
      .map((hit, idx) => makeResult(providerId, hit, idx, now));
    return { results, totalResults: results.length };
  };
  return Object.fromEntries(Object.keys(EXTRA_BUILDERS).map((id) => [id, normalize(id)]));
}
