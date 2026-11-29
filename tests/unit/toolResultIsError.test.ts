/**
 * Zed's Anthropic wire (strict serde) requires `is_error` on every tool_result;
 * omitting it 400s every tool round-trip after the first turn. Anthropic treats
 * it as optional (default false), so it is always emitted (decolua/9router 7372d38).
 */
import { describe, expect, it } from "vitest";
import { openaiToClaudeRequest } from "@/server/llm-gateway/engine/translator/request/openai-to-claude";

function toolResults(messages: unknown[]) {
  const out = openaiToClaudeRequest("claude-x", { messages }, false) as { messages: Array<{ content: Array<Record<string, unknown>> }> };
  return out.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === "tool_result");
}

const call = { role: "assistant", content: null, tool_calls: [{ id: "t1", type: "function", function: { name: "ls", arguments: "{}" } }] };

describe("tool_result.is_error", () => {
  it("is false on a plain role:tool result", () => {
    expect(toolResults([{ role: "user", content: "x" }, call, { role: "tool", tool_call_id: "t1", content: "ok" }])[0].is_error).toBe(false);
  });

  it("is true when the tool message says it failed", () => {
    expect(toolResults([{ role: "user", content: "x" }, call, { role: "tool", tool_call_id: "t1", content: "boom", status: "error" }])[0].is_error).toBe(true);
  });

  it("is present on a Claude-shaped tool_result part too", () => {
    const parts = toolResults([{ role: "user", content: "x" }, call, { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] }]);
    expect(parts[0].is_error).toBe(false);
  });
});
