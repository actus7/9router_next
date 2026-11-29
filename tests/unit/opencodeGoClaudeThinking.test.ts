/**
 * OpenCode Go's /messages lane serves DeepSeek with Anthropic's adaptive
 * thinking (`thinking:{type:"adaptive"}` + `output_config.effort`), and the
 * DeepSeek pass-back rule applies there too: a tool_use turn without a
 * thinking block needs an unsigned placeholder (decolua/9router 633c82f).
 */
import { describe, expect, it } from "vitest";
import { applyThinking } from "@/server/llm-gateway/engine/translator/concerns/thinkingUnified";
import { prepareClaudeRequest } from "@/server/llm-gateway/engine/translator/formats/claude";

const MODEL = "deepseek-v4-pro";

describe("OpenCode Go /messages thinking", () => {
  it("sends adaptive thinking with output_config.effort on the claude transport", () => {
    const body = applyThinking("claude", `${MODEL}(high)`, { model: MODEL, messages: [] }, "opencode-go");
    expect(body.thinking).toEqual({ type: "adaptive" });
    expect(body.output_config).toEqual({ effort: "high" });
  });

  it("adds an unsigned thinking placeholder to a tool_use turn under adaptive thinking", () => {
    const body: Record<string, unknown> = {
      model: MODEL,
      thinking: { type: "adaptive" },
      messages: [
        { role: "user", content: "list files" },
        { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "ls", input: {} }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "a.txt" }] },
      ],
    };
    prepareClaudeRequest(body, "opencode-go");
    const assistant = (body.messages as Array<{ role: string; content: Array<Record<string, unknown>> }>).find((m) => m.role === "assistant")!;
    expect(assistant.content[0]).toMatchObject({ type: "thinking" });
    expect(assistant.content[0].signature).toBeUndefined();
  });

  it("leaves non-DeepSeek opencode-go models alone", () => {
    const body: Record<string, unknown> = {
      model: "minimax-m3",
      thinking: { type: "adaptive" },
      messages: [
        { role: "user", content: "x" },
        { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "ls", input: {} }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "a" }] },
      ],
    };
    prepareClaudeRequest(body, "opencode-go");
    const assistant = (body.messages as Array<{ role: string; content: Array<Record<string, unknown>> }>).find((m) => m.role === "assistant")!;
    expect(assistant.content.some((b) => b.type === "thinking")).toBe(false);
  });
});
