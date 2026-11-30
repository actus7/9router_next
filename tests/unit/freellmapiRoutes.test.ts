import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getProviderCredentials = vi.hoisted(() => vi.fn());
const handleChat = vi.hoisted(() => vi.fn());
const handleSearch = vi.hoisted(() => vi.fn());
const runDecision = vi.hoisted(() => vi.fn());
const buildModelsList = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/server/llm-gateway/auth/accountSelection", () => ({ getProviderCredentials }));
vi.mock("@/server/llm-gateway/chat", () => ({ handleChat }));
vi.mock("@/server/llm-gateway/search", () => ({ handleSearch }));
vi.mock("@/server/llm-gateway/translator", () => ({ initTranslators: vi.fn() }));
vi.mock("@/server/decisions/systemOne/router", () => ({ runDecision }));
vi.mock("@/server/application/use-cases/http/v1/models/buildModelsList", () => ({ buildModelsList }));

import { handleLegacyCompletions } from "@/server/llm-gateway/application/legacyCompletions";
import { handleModerations, handleRerank } from "@/server/llm-gateway/application/rerankAndModerations";
import { handleMcpPOST } from "@/server/application/use-cases/http/mcp";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const post = (path: string, body: unknown) =>
  new Request(`http://gw.test${path}`, { method: "POST", headers: { authorization: "Bearer sk-test" }, body: JSON.stringify(body) });

beforeEach(() => {
  getProviderCredentials.mockReset();
  handleChat.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe("POST /v1/completions (legacy)", () => {
  it("turns prompt + suffix into an autocomplete chat and answers as text_completion", async () => {
    handleChat.mockResolvedValue(json({ id: "x1", created: 1, model: "m", choices: [{ index: 0, message: { content: "return a + b" }, finish_reason: "stop" }], usage: { total_tokens: 9 } }));
    const res = await handleLegacyCompletions(post("/v1/completions", { model: "m", prompt: "def add(a, b):\n    ", suffix: "\n", max_tokens: 16 }), handleChat);
    const sentBody = await (handleChat.mock.calls[0][0] as Request).json();
    expect(sentBody.messages[0].role).toBe("system");
    expect(sentBody.messages[1].content).toContain("Suffix after cursor");
    expect(sentBody).not.toHaveProperty("prompt");
    expect((handleChat.mock.calls[0][0] as Request).headers.get("authorization")).toBe("Bearer sk-test");
    expect(await res.json()).toMatchObject({ id: "cmpl-x1", object: "text_completion", choices: [{ text: "return a + b", finish_reason: "stop" }], usage: { total_tokens: 9 } });
  });

  it("reshapes a streamed answer chunk by chunk", async () => {
    const chunk = (content: string, finish: string | null = null) => `data: ${JSON.stringify({ id: "s", model: "m", choices: [{ index: 0, delta: { content }, finish_reason: finish }] })}\n\n`;
    handleChat.mockResolvedValue(new Response(chunk("a") + chunk("b", "stop") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } }));
    const res = await handleLegacyCompletions(post("/v1/completions", { model: "m", prompt: "x", stream: true }), handleChat);
    const lines = (await res.text()).split("\n").filter((l) => l.startsWith("data: "));
    expect(lines.at(-1)).toBe("data: [DONE]");
    expect(lines.slice(0, -1).map((l) => JSON.parse(l.slice(6)).choices[0].text).join("")).toBe("ab");
    expect(JSON.parse(lines[0].slice(6)).object).toBe("text_completion");
  });

  it("400s a request without a prompt, without calling chat", async () => {
    expect((await handleLegacyCompletions(post("/v1/completions", { model: "m" }), handleChat)).status).toBe(400);
    expect(handleChat).not.toHaveBeenCalled();
  });
});

describe("POST /v1/rerank and /v1/moderations", () => {
  it("falls through a rejected Cohere key to Jina and returns Cohere-shaped results", async () => {
    getProviderCredentials.mockImplementation(async (provider: string, excluded: Set<string>) =>
      provider === "cohere" && !excluded.has("c1") ? { connectionId: "c1", apiKey: "ck" } : provider === "jina-ai" && !excluded.has("j1") ? { connectionId: "j1", apiKey: "jk" } : null);
    const fetchMock = vi.fn(async (url: string) => (url.includes("cohere") ? json({}, 401) : json({ results: [{ index: 1, relevance_score: 0.9 }, { index: 0, relevance_score: 0.1 }] })));
    vi.stubGlobal("fetch", fetchMock);
    const res = await handleRerank(post("/v1/rerank", { query: "q", documents: ["a", "b"], return_documents: true }));
    expect(await res.json()).toMatchObject({ model: "jina-ai/jina-reranker-v2-base-multilingual", results: [{ index: 1, relevance_score: 0.9, document: { text: "b" } }, { index: 0 }] });
  });

  it("a provider-prefixed model pins that provider, and Voyage's data[] is normalized", async () => {
    getProviderCredentials.mockImplementation(async (provider: string, excluded: Set<string>) => (provider === "voyage-ai" && !excluded.has("v") ? { connectionId: "v", apiKey: "vk" } : null));
    const fetchMock = vi.fn(async () => json({ data: [{ index: 0, relevance_score: 0.5 }] }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await handleRerank(post("/v1/rerank", { model: "voyage-ai/rerank-2.5-lite", query: "q", documents: ["a"], top_n: 1 }));
    expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toMatchObject({ model: "rerank-2.5-lite", top_k: 1 });
    expect((await res.json()).results).toEqual([{ index: 0, relevance_score: 0.5 }]);
  });

  it("503s moderation with nothing connected", async () => {
    getProviderCredentials.mockResolvedValue(null);
    const res = await handleModerations(post("/v1/moderations", { input: "hi" }));
    expect(res.status).toBe(503);
    expect((await res.json()).error.message).toMatch(/No moderation provider connected/);
  });
});

describe("POST /mcp", () => {
  const rpc = (body: unknown) => handleMcpPOST(post("/mcp", body));

  it("initializes and lists its tools, Code Mode included", async () => {
    expect((await (await rpc({ jsonrpc: "2.0", id: 1, method: "initialize" })).json()).result.protocolVersion).toBe("2025-06-18");
    const tools = (await (await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json()).result.tools.map((t: { name: string }) => t.name);
    expect(tools).toEqual(["list_models", "chat", "web_search", "decide", "execute_code"]);
  });

  it("runs a tool as the same caller and reports a failing tool as isError, not a protocol error", async () => {
    handleSearch.mockResolvedValue(json({ provider: "parallel", results: [{ title: "T", url: "https://u", snippet: "s", extra: 1 }] }));
    const ok = (await (await rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "web_search", arguments: { query: "q" } } })).json()).result;
    expect(ok.structuredContent).toEqual({ provider: "parallel", results: [{ title: "T", url: "https://u", snippet: "s" }] });
    expect((handleSearch.mock.calls[0][0] as Request).headers.get("authorization")).toBe("Bearer sk-test");
    runDecision.mockRejectedValue(new Error("no backend"));
    const failed = (await (await rpc({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "decide", arguments: { state: "s", questions: {} } } })).json()).result;
    expect(failed).toMatchObject({ isError: true, content: [{ text: "no backend" }] });
  });

  it("rejects batches and unknown tools, and acks a notification with 202", async () => {
    expect((await rpc([{ jsonrpc: "2.0", id: 1, method: "ping" }])).status).toBe(400);
    expect((await (await rpc({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "constructor" } })).json()).error.code).toBe(-32602);
    expect((await rpc({ jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
  });
});
