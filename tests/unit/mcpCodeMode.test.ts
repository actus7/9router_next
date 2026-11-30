import { describe, expect, it, vi } from "vitest";

const buildModelsList = vi.hoisted(() => vi.fn(async () => [{ id: "a/model-1" }, { id: "b/model-2" }]));
vi.mock("@/server/application/use-cases/http/v1/models/buildModelsList", () => ({ buildModelsList }));
vi.mock("@/server/llm-gateway/chat", () => ({ handleChat: vi.fn() }));
vi.mock("@/server/llm-gateway/search", () => ({ handleSearch: vi.fn() }));
vi.mock("@/server/llm-gateway/translator", () => ({ initTranslators: vi.fn() }));
vi.mock("@/server/decisions/systemOne/router", () => ({ runDecision: vi.fn() }));

import { handleMcpPOST } from "@/server/application/use-cases/http/mcp";

const rpc = async (method: string, params?: Record<string, unknown>) => {
  const response = await handleMcpPOST(
    new Request("http://gateway.local/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  return (await response.json()) as { result: Record<string, unknown> };
};

describe("/mcp Code Mode", () => {
  it("lists execute_code next to the other tools", async () => {
    const { result } = await rpc("tools/list");
    const names = (result.tools as Array<{ name: string }>).map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(["list_models", "chat", "execute_code"]));
  });

  it("runs code that calls the server's own tools and returns only what it kept", async () => {
    const { result } = await rpc("tools/call", {
      name: "execute_code",
      arguments: {
        code: "const { models } = await tools.list_models({}); return { count: models.length, names: catalog.map((t) => t.name) };",
      },
    });
    expect(result.isError).toBeUndefined();
    const outcome = result.structuredContent as { ok: boolean; result: { count: number; names: string[] } };
    expect(outcome.ok).toBe(true);
    expect(outcome.result.count).toBe(2);
    expect(outcome.result.names).not.toContain("execute_code");
  });
});
