/**
 * An OpenAI tool result continues the user's turn, so it keeps the turn's
 * thinking config. Dropping it made every tool round-trip answer without
 * thinking (decolua/9router cff5328, #5171).
 */
import { describe, expect, it } from "vitest";
import { normalizeThinkingConfig } from "@/server/llm-gateway/engine/services/provider";

describe("normalizeThinkingConfig", () => {
  it.each([{ type: "enabled", budget_tokens: 4096 }, { type: "adaptive" }, { type: "disabled" }])(
    "keeps thinking $type on a tool-result turn",
    (thinking) => {
      const body = { messages: [{ role: "tool", tool_call_id: "c1", content: "done" }], thinking };
      expect(normalizeThinkingConfig(body as never).thinking).toEqual(thinking);
    },
  );

  it("still drops it on an assistant-last turn", () => {
    const body = { messages: [{ role: "assistant", content: "ok" }], thinking: { type: "enabled" } };
    expect(normalizeThinkingConfig(body as never).thinking).toBeUndefined();
  });
});
