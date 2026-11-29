/**
 * A Gemini turn can carry several functionResponse parts (parallel calls) and
 * more parts after them. The converter returned on the first functionResponse,
 * dropping the rest — the provider then refused an unanswered tool call
 * (decolua/9router ef2af4d, #2393).
 */
import { describe, expect, it } from "vitest";
import { translateRequest } from "@/server/llm-gateway/engine/translator/index";
import { FORMATS } from "@/server/llm-gateway/engine/translator/formats";

describe("Gemini parallel tool results", () => {
  it("keeps every functionResponse, then the follow-up text, in order", () => {
    const out = translateRequest(FORMATS.GEMINI, FORMATS.OPENAI, "gemini-x", {
      contents: [
        { role: "user", parts: [{ text: "go" }] },
        { role: "model", parts: [{ functionCall: { name: "a", args: {} } }, { functionCall: { name: "b", args: {} } }] },
        { role: "user", parts: [
          { functionResponse: { name: "a", response: { result: "A" } } },
          { functionResponse: { name: "b", response: { result: "B" } } },
          { text: "and now?" },
        ] },
      ],
    }, false) as unknown as { messages: Array<Record<string, unknown>> };
    const tail = out.messages.slice(-3);
    expect(tail.map((m) => m.role)).toEqual(["tool", "tool", "user"]);
    expect(tail.map((m) => m.tool_call_id).slice(0, 2)).toEqual(["call_a", "call_b"]);
    expect(tail[2].content).toBe("and now?");
  });
});
