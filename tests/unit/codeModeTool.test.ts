import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `execute_code` decides what the model's code may call from the persisted
 * conversation — never from the `tools` the run body posted, which with Code
 * Mode on is only `execute_code` itself.
 */

const getHarnessConversation = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db/repos/harnessConversationsRepo", () => ({ getHarnessConversation }));

import { executeCodeModeTool } from "@/server/harness/tools/codeModeTool";
import type { ServerToolContext } from "@/server/harness/tools/serverToolCall";

const mcpServer = {
  id: "gh",
  name: "GitHub",
  url: "https://mcp.example.com",
  enabled: true,
  authToken: "secret-token",
  tools: [
    { name: "list_issues", description: "List issues", inputSchema: { type: "object" }, runtimeName: "mcp_gh_0" },
  ],
};

function conversation(pluginOverrides: Record<string, boolean>) {
  return { id: "S", agentPresetId: "minimal", pluginOverrides, mcpServers: [mcpServer] };
}

const context: ServerToolContext = {
  sessionId: "S",
  authorization: "Bearer run-key",
  // What the body claimed: irrelevant to what the code may call.
  enabledToolNames: new Set(["execute_code"]),
  mcpRuntimeNames: new Set(),
  model: null,
  deadline: Date.now() + 10_000,
};

const run = async (code: string, execute = vi.fn(async () => JSON.stringify({ ok: true, result: 1 }))) => ({
  outcome: JSON.parse(await executeCodeModeTool({ code }, context, execute)),
  execute,
});

beforeEach(() => vi.clearAllMocks());

describe("execute_code", () => {
  it("refuses when the conversation has Code Mode off", async () => {
    getHarnessConversation.mockResolvedValue(conversation({}));
    const { outcome, execute } = await run("return 1");
    expect(outcome).toMatchObject({ ok: false, error: expect.stringMatching(/Code Mode is off/) });
    expect(execute).not.toHaveBeenCalled();
  });

  it("builds the catalogue from the stored conversation, without credentials", async () => {
    getHarnessConversation.mockResolvedValue(
      conversation({ "tool-code-mode": true, "tool-web-search": true }),
    );
    const { outcome } = await run("return catalog");
    expect(outcome.ok).toBe(true);
    const names = outcome.result.map((tool: { name: string }) => tool.name);
    expect(names).toEqual(expect.arrayContaining(["web_search", "mcp_gh_0"]));
    expect(names).not.toContain("execute_code");
    expect(outcome.result.find((t: { name: string }) => t.name === "mcp_gh_0").source).toBe("mcp:gh");
    expect(JSON.stringify(outcome)).not.toContain("secret-token");
  });

  it("dispatches inner calls with the stored inventory as the enabled set", async () => {
    getHarnessConversation.mockResolvedValue(conversation({ "tool-code-mode": true }));
    const { outcome, execute } = await run("return await tools.mcp_gh_0({ state: 'open' })");
    expect(outcome).toMatchObject({ ok: true, result: { ok: true, result: 1 } });
    const [call, inner] = execute.mock.calls[0] as unknown as [
      { name: string; arguments: string },
      ServerToolContext,
    ];
    expect(call).toMatchObject({ name: "mcp_gh_0", arguments: '{"state":"open"}' });
    expect(inner.mcpRuntimeNames.has("mcp_gh_0")).toBe(true);
    expect(inner.enabledToolNames.has("execute_code")).toBe(false);
  });

  it("rejects a tool the conversation does not have, and cannot recurse", async () => {
    getHarnessConversation.mockResolvedValue(conversation({ "tool-code-mode": true }));
    const { outcome, execute } = await run(
      "const out = []; for (const t of ['web_fetch', 'execute_code']) { try { await tools[t]({}); } catch (e) { out.push(e.message); } } return out;",
    );
    expect(outcome.result).toEqual([
      "Tool not available in this conversation: web_fetch",
      "Tool not available in this conversation: execute_code",
    ]);
    expect(execute).not.toHaveBeenCalled();
  });
});
