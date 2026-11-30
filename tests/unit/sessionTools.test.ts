import { describe, expect, it } from "vitest";
import { resolveSessionPlugins } from "@/shared/harness/agentPlugins";
import { codeModeOnlyTools, getSessionRuntimeTools } from "@/shared/harness/sessionTools";

const mcpServers = [
  {
    id: "gh",
    enabled: true,
    tools: [{ name: "list", description: "List", inputSchema: { type: "object" }, runtimeName: "mcp_gh_0" }],
  },
];

describe("getSessionRuntimeTools", () => {
  it("joins plugin tools, MCP tools and the tools plugins bring along", () => {
    const names = getSessionRuntimeTools({
      plugins: resolveSessionPlugins("standard"),
      mcpServers,
    }).map((tool) => tool.function.name);
    expect(names).toEqual(expect.arrayContaining(["web_search", "mcp_gh_0", "load_skill_file"]));
    expect(names).not.toContain("execute_code");
  });
});

describe("codeModeOnlyTools", () => {
  it("leaves the list alone without Code Mode", () => {
    const tools = getSessionRuntimeTools({ plugins: resolveSessionPlugins("research"), mcpServers });
    expect(codeModeOnlyTools(tools)).toEqual(tools);
  });

  it("offers execute_code alone, naming what it can call", () => {
    const tools = getSessionRuntimeTools({
      plugins: resolveSessionPlugins("minimal", { "tool-code-mode": true, "tool-web-search": true }),
      mcpServers,
    });
    const offered = codeModeOnlyTools(tools);
    expect(offered.map((tool) => tool.function.name)).toEqual(["execute_code"]);
    expect(offered[0]!.function.description).toMatch(/Callable tools: web_search, mcp_gh_0\.$/);
  });
});
