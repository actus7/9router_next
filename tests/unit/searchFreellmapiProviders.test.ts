import { describe, expect, it } from "vitest";

import { buildSearchRequest } from "@/server/llm-gateway/engine/handlers/search/callers";
import { normalizeSearchResponse } from "@/server/llm-gateway/engine/handlers/search/normalizers";
import { AI_PROVIDERS } from "@/shared/constants/providers";

const params = (extra: Record<string, unknown> = {}) => ({ query: "node release", searchType: "web", maxResults: 3, ...extra });
const configOf = (id: string) => ({ id, ...(AI_PROVIDERS[id]?.searchConfig as Record<string, unknown>) }) as { id: string; baseUrl: string };
const bodyOf = (init: RequestInit) => JSON.parse(String(init.body));
const headersOf = (init: RequestInit) => init.headers as Record<string, string>;

describe("search providers ported from freellmapi", () => {
  it("are registered as web search providers; Parallel and Keenable need no key", () => {
    for (const id of ["parallel", "keenable", "serpsearch", "outcrawl", "tinyfish"]) {
      expect(AI_PROVIDERS[id]?.serviceKinds).toContain("webSearch");
    }
    expect((AI_PROVIDERS.parallel.searchConfig as { authType: string }).authType).toBe("none");
    expect((AI_PROVIDERS.keenable.searchConfig as { authType: string }).authType).toBe("none");
  });

  it("Parallel goes through the anonymous MCP with no key, the REST API with one", () => {
    const anon = buildSearchRequest(configOf("parallel"), params());
    expect(anon.url).toBe("https://search.parallel.ai/mcp");
    expect(bodyOf(anon.init)).toMatchObject({ method: "tools/call", params: { name: "web_search", arguments: { objective: "node release" } } });
    const keyed = buildSearchRequest(configOf("parallel"), params({ token: "pk" }));
    expect(keyed.url).toBe("https://api.parallel.ai/v1/search");
    expect(headersOf(keyed.init)["x-api-key"]).toBe("pk");
  });

  it("unwraps Parallel's MCP tool result and rejects a tool error", () => {
    const text = JSON.stringify({ results: [{ url: "https://nodejs.org/a", title: "A", excerpts: ["x", "y"] }] });
    const out = normalizeSearchResponse("parallel", { jsonrpc: "2.0", result: { content: [{ type: "text", text }] } }, "q", "web");
    expect(out.results).toHaveLength(1);
    expect(out.results[0]).toMatchObject({ url: "https://nodejs.org/a", snippet: "x … y" });
    expect(() => normalizeSearchResponse("parallel", { jsonrpc: "2.0", result: { isError: true, content: [{ type: "text", text: "rate limit" }] } }, "q", "web")).toThrow(/rate limit/);
  });

  it("Keenable uses /search/public with its app title when keyless, /search with X-API-Key otherwise", () => {
    const anon = buildSearchRequest(configOf("keenable"), params());
    expect(anon.url).toBe("https://api.keenable.ai/v1/search/public");
    expect(headersOf(anon.init)["X-Keenable-Title"]).toBeTruthy();
    expect(headersOf(anon.init)["X-API-Key"]).toBeUndefined();
    const keyed = buildSearchRequest(configOf("keenable"), params({ token: "kk" }));
    expect(keyed.url).toBe("https://api.keenable.ai/v1/search");
    expect(headersOf(keyed.init)["X-API-Key"]).toBe("kk");
  });

  it("SerpSearch picks the news vertical and flattens its article groups", () => {
    expect(buildSearchRequest(configOf("serpsearch"), params({ searchType: "news", token: "s" })).url)
      .toBe("https://api.serpsearch.com/api/v1/news?query=node+release");
    const news = normalizeSearchResponse("serpsearch", [{ articles: [{ title: "N", url: "https://n.example/1", description: "d" }] }] as never, "q", "news");
    expect(news.results[0]).toMatchObject({ title: "N", snippet: "d" });
    const web = normalizeSearchResponse("serpsearch", { organic_results: [{ title: "W", url: "https://w.example", description: "e" }] }, "q", "web");
    expect(web.results[0]).toMatchObject({ title: "W" });
  });

  it("Outcrawl and TinyFish send their own auth and drop hits without an http URL", () => {
    const out = buildSearchRequest(configOf("outcrawl"), params({ token: "o" }));
    expect(headersOf(out.init).Authorization).toBe("Bearer o");
    expect(bodyOf(out.init)).toEqual({ query: "node release", limit: 3 });
    const tf = buildSearchRequest(configOf("tinyfish"), params({ token: "t" }));
    expect(tf.url).toBe("https://api.search.tinyfish.ai/?query=node+release&domain_type=web");
    expect(headersOf(tf.init)["X-API-Key"]).toBe("t");
    const hits = normalizeSearchResponse("outcrawl", { hits: [{ url: "javascript:alert(1)", title: "bad" }, { url: "https://ok.example", snippet: "s" }] }, "q", "web");
    expect(hits.results.map((r) => r.url)).toEqual(["https://ok.example"]);
  });
});
