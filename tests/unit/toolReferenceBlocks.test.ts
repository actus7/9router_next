/**
 * Claude Code's deferred tool loading returns `tool_reference` blocks inside a
 * tool_result, and they resolve against tools[] by name. Two places changed
 * tools[] without following them (decolua/9router v0.5.116/v0.5.119):
 * - cloaking renamed client tools but not their references → Claude 400
 *   "Tool reference '<name>' not found";
 * - the MCP dedupe dropped a tool still referenced → z.ai 400 (code 1210).
 */
import { describe, expect, it } from "vitest";
import { cloakClaudeTools } from "@/server/llm-gateway/engine/utils/claudeCloaking";
import { dedupeTools } from "@/server/llm-gateway/engine/utils/toolDeduper";
import { CLAUDE_TOOL_SUFFIX } from "@/server/llm-gateway/engine/config/appConstants";

const toolResult = (parts: unknown[]) => ({ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: parts }] });

describe("tool_reference blocks", () => {
  it("follow the cloaking rename of a client tool", () => {
    const { body } = cloakClaudeTools({
      tools: [{ name: "Read", input_schema: { type: "object" } }],
      messages: [toolResult([{ type: "tool_reference", tool_name: "Read" }, { type: "tool_reference", tool_name: "SomethingElse" }])],
    }) as unknown as { body: { messages: Array<{ content: Array<{ content: Array<{ tool_name: string }> }> }> } };
    const parts = body.messages[0].content[0].content;
    expect(parts[0].tool_name).toBe(`Read${CLAUDE_TOOL_SUFFIX}`);
    // Not a client tool we renamed: left alone.
    expect(parts[1].tool_name).toBe("SomethingElse");
  });

  it("are removed when the dedupe strips the tool, leaving a note when nothing remains", () => {
    const messages = [
      toolResult([{ type: "tool_reference", tool_name: "WebSearch" }]),
      toolResult([{ type: "tool_reference", tool_name: "WebSearch" }, { type: "tool_reference", tool_name: "Read" }]),
    ];
    const { stripped } = dedupeTools([{ name: "mcp__exa__web_search_exa" }, { name: "WebSearch" }, { name: "Read" }], messages);
    expect(stripped).toContain("WebSearch");
    const first = (messages[0].content[0] as { content: Array<{ type: string; text?: string }> }).content;
    expect(first).toEqual([{ type: "text", text: "[Tool WebSearch is unavailable]" }]);
    const second = (messages[1].content[0] as { content: Array<{ tool_name?: string }> }).content;
    expect(second).toEqual([{ type: "tool_reference", tool_name: "Read" }]);
  });
});
