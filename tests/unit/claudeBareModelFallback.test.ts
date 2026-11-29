/**
 * A bare `claude-*` id infers provider "anthropic" (API key). With no
 * anthropic connection but an active Claude OAuth one, it should use "claude"
 * instead of failing "No active credentials for provider: anthropic"
 * (decolua/9router 29f3db1).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const connections = vi.hoisted(() => ({ anthropic: [] as unknown[], claude: [] as unknown[] }));

vi.mock("@/lib/db/repos/aliasRepo", () => ({ getModelAliases: async () => ({}) }));
vi.mock("@/lib/db/repos/combosRepo", () => ({ getComboByName: async () => null }));
vi.mock("@/lib/db/repos/nodesRepo", () => ({ getProviderNodes: async () => [] }));
vi.mock("@/lib/db/repos/connectionsRepo", () => ({
  getProviderConnections: async ({ provider }: { provider: "anthropic" | "claude" }) => connections[provider] ?? [],
}));

import { getModelInfo } from "@/server/llm-gateway/application/modelResolution";

describe("bare claude-* model routing", () => {
  beforeEach(() => {
    connections.anthropic = [];
    connections.claude = [];
  });

  it("keeps provider anthropic when nothing is connected", async () => {
    expect(await getModelInfo("claude-sonnet-5-5")).toMatchObject({ provider: "anthropic", model: "claude-sonnet-5-5" });
  });

  it("uses the Claude OAuth connection when no anthropic connection is active", async () => {
    connections.claude = [{ id: "c1" }];
    expect(await getModelInfo("claude-sonnet-5-5")).toMatchObject({ provider: "claude", model: "claude-sonnet-5-5" });
  });

  it("keeps anthropic when an anthropic connection is active", async () => {
    connections.anthropic = [{ id: "a1" }];
    connections.claude = [{ id: "c1" }];
    expect(await getModelInfo("claude-sonnet-5-5")).toMatchObject({ provider: "anthropic" });
  });

  it("does not touch an explicit provider prefix", async () => {
    connections.claude = [{ id: "c1" }];
    expect(await getModelInfo("anthropic/claude-sonnet-5-5")).toMatchObject({ provider: "anthropic", model: "claude-sonnet-5-5" });
  });

  it("does not touch other model families", async () => {
    connections.claude = [{ id: "c1" }];
    expect((await getModelInfo("gpt-4o")).provider).not.toBe("claude");
  });
});
