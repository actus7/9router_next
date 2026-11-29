/**
 * DashScope (Alibaba) honours Claude-style cache_control on OpenAI messages,
 * and the providers declare it (`quirks.preserveCacheControl`). But the
 * Claude→OpenAI step flattened system blocks and collapsed text parts before
 * the filter that keeps the markers ran, so they were gone anyway
 * (decolua/9router a61b5a6, #2069).
 */
import { describe, expect, it } from "vitest";
import { translateRequest } from "@/server/llm-gateway/engine/translator/index";
import { FORMATS } from "@/server/llm-gateway/engine/translator/formats";

const CACHE = { type: "ephemeral" };
const claudeBody = () => ({
  model: "qwen4-max",
  system: [
    { type: "text", text: "x-anthropic-billing-header: cc_version=1;" },
    { type: "text", text: "You are X", cache_control: CACHE },
  ],
  messages: [{ role: "user", content: [{ type: "text", text: "big doc", cache_control: CACHE }] }],
  max_tokens: 64,
});

function run(provider: string) {
  return translateRequest(FORMATS.CLAUDE, FORMATS.OPENAI, "qwen4-max", claudeBody(), false, null, provider) as unknown as { messages: Array<{ role: string; content: unknown }> };
}

describe("Claude cache markers to a cache-aware OpenAI target", () => {
  it("keeps the system and user markers for DashScope", () => {
    const out = run("alitp-intl");
    const system = out.messages.find((m) => m.role === "system")!.content as Array<Record<string, unknown>>;
    expect(Array.isArray(system)).toBe(true);
    expect(system.at(-1)).toMatchObject({ text: "You are X", cache_control: CACHE });
    expect(JSON.stringify(system)).not.toContain("billing-header");
    const user = out.messages.find((m) => m.role === "user")!.content as Array<Record<string, unknown>>;
    expect(user[0]).toMatchObject({ text: "big doc", cache_control: CACHE });
  });

  it("stays flattened for a target that does not honour them", () => {
    const out = run("openai");
    expect(typeof out.messages.find((m) => m.role === "system")!.content).toBe("string");
  });
});
