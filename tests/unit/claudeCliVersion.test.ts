/**
 * Anthropic gates new models on a minimum Claude Code version
 * (`claude_code_version_too_old`), so a hardcoded `claude-cli/2.1.92` goes stale
 * with every launch. The live version comes from npm, never below a floor, and
 * `CLAUDE_CLI_VERSION` pins it (decolua/9router 43bc940).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const FLOOR = "2.1.322";

async function load() {
  vi.resetModules();
  return import("@/server/llm-gateway/engine/utils/claudeCliVersion");
}

const npm = (version: string) => vi.fn(async () => new Response(JSON.stringify({ version }), { status: 200 }));

describe("Claude CLI version", () => {
  beforeEach(() => vi.unstubAllEnvs());
  afterEach(() => vi.unstubAllEnvs());

  it("never advertises below the floor, even before npm answers", async () => {
    const m = await load();
    expect(m.getClaudeCliVersion()).toBe(FLOOR);
    expect(m.applyClaudeCliVersion({ "User-Agent": "claude-cli/2.1.92 (external, sdk-cli)" })).toEqual({
      "User-Agent": `claude-cli/${FLOOR} (external, sdk-cli)`,
    });
  });

  it("follows the latest npm release above the floor", async () => {
    const m = await load();
    const fetchImpl = npm("2.1.400");
    expect(await m.ensureClaudeCliVersion(fetchImpl as never)).toBe("2.1.400");
    expect(fetchImpl).toHaveBeenCalledWith("https://registry.npmjs.org/@anthropic-ai/claude-code/latest", expect.anything());
    // Cached: no second lookup inside the TTL.
    await m.ensureClaudeCliVersion(fetchImpl as never);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("ignores an npm answer below the floor or malformed, and a failed lookup", async () => {
    const m = await load();
    expect(await m.ensureClaudeCliVersion(npm("2.0.1") as never)).toBe(FLOOR);
    const m2 = await load();
    expect(await m2.ensureClaudeCliVersion(vi.fn(async () => { throw new Error("offline"); }) as never)).toBe(FLOOR);
  });

  it("CLAUDE_CLI_VERSION pins the version and skips npm", async () => {
    vi.stubEnv("CLAUDE_CLI_VERSION", "2.1.500");
    const m = await load();
    const fetchImpl = npm("2.1.999");
    expect(await m.ensureClaudeCliVersion(fetchImpl as never)).toBe("2.1.500");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rewrites claude-cli in Headers and leaves other headers alone", async () => {
    const m = await load();
    const out = m.applyClaudeCliVersion(new Headers({ "user-agent": "claude-cli/2.1.92 (external, cli)", "x-app": "cli" })) as Headers;
    expect(out.get("user-agent")).toBe(`claude-cli/${FLOOR} (external, cli)`);
    expect(out.get("x-app")).toBe("cli");
  });

  it("the registry and the billing header no longer carry 2.1.92", async () => {
    const { PROVIDERS } = await import("@/server/llm-gateway/engine/config/providers");
    expect(String((PROVIDERS.claude as { headers: Record<string, string> }).headers["User-Agent"])).not.toContain("2.1.92");
  });
});
