/**
 * Mistral streams `delta.content` as an array of parts, thinking included
 * (`{type:"thinking", thinking:[{type:"text",text}]}`). Claude-format clients
 * received the raw array as `text_delta.text` and the reasoning leaked into
 * the answer (decolua/9router 213558f).
 */
import { describe, expect, it } from "vitest";
import { translateResponse, initState } from "@/server/llm-gateway/engine/translator/index";
import { FORMATS } from "@/server/llm-gateway/engine/translator/formats";

type Event = { type: string; delta?: { type: string; text?: unknown; thinking?: unknown } };

function events(content: unknown): Event[] {
  const state = initState(FORMATS.CLAUDE) as Record<string, unknown>;
  const out = translateResponse(FORMATS.OPENAI, FORMATS.CLAUDE, {
    id: "c1", model: "mistral-large-4", choices: [{ index: 0, delta: { content } }],
  }, state) as Event[] | null;
  return out ?? [];
}

describe("Mistral array content to Claude", () => {
  it("sends text as a string and thinking as thinking_delta", () => {
    const out = events([
      { type: "thinking", thinking: [{ type: "text", text: "hmm" }] },
      { type: "text", text: "Oi" },
    ]);
    const deltas = out.filter((e) => e.type === "content_block_delta").map((e) => e.delta);
    expect(deltas).toContainEqual({ type: "thinking_delta", thinking: "hmm" });
    expect(deltas).toContainEqual({ type: "text_delta", text: "Oi" });
    for (const d of deltas) if (d?.type === "text_delta") expect(typeof d.text).toBe("string");
  });

  it("emits nothing for an array with no text", () => {
    const out = events([{ type: "thinking", thinking: [{ type: "text", text: "only thought" }] }]);
    expect(out.some((e) => e.delta?.type === "text_delta")).toBe(false);
  });
});
