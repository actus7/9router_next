/**
 * Claude Code puts a per-turn `x-anthropic-billing-header: cc_version=…; cch=…`
 * line at the top of its system prompt. Merged into the cached system block it
 * changes every turn, so the prompt cache was split in two (decolua/9router
 * 971ae63, #5739). It must be stripped before the merge.
 */
import { describe, expect, it } from "vitest";
import { openaiToClaudeRequest } from "@/server/llm-gateway/engine/translator/request/openai-to-claude";

const HEADER = "x-anthropic-billing-header: cc_version=2.1.400.a1b; cc_entrypoint=cli; cch=9f3e2;";

function systemTexts(body: Record<string, unknown>): string[] {
  return ((body.system as Array<{ text: string }>) ?? []).map((b) => b.text);
}

describe("billing header in an OpenAI-shaped system prompt", () => {
  it("is stripped from a string system message", () => {
    const out = openaiToClaudeRequest("claude-x", { messages: [{ role: "system", content: `${HEADER}\nYou are X` }, { role: "user", content: "hi" }] }, false);
    const texts = systemTexts(out);
    expect(texts.join("\n")).not.toContain("x-anthropic-billing-header");
    expect(texts.join("\n")).toContain("You are X");
  });

  it("is stripped from a text part, and a part that held only the header disappears", () => {
    const out = openaiToClaudeRequest("claude-x", {
      messages: [
        { role: "system", content: [{ type: "text", text: HEADER }, { type: "text", text: "You are X" }] },
        { role: "user", content: "hi" },
      ],
    }, false);
    const joined = systemTexts(out).join("\n");
    expect(joined).not.toContain("x-anthropic-billing-header");
    expect(joined).toContain("You are X");
    expect(joined.startsWith("\n")).toBe(false);
  });

  it("is case-insensitive and handles CRLF", () => {
    const out = openaiToClaudeRequest("claude-x", { messages: [{ role: "system", content: `X-Anthropic-Billing-Header: cc_version=1;\r\nYou are X` }, { role: "user", content: "hi" }] }, false);
    expect(systemTexts(out).join("\n")).not.toMatch(/billing-header/i);
  });
});
