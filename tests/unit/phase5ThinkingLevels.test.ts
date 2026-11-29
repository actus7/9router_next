import { describe, expect, it } from "vitest";

import { getThinkingLevels } from "@/server/llm-gateway/engine/providers/thinkingLevels";

describe("Phase 5 thinking levels", () => {
  it("offers low/medium/high for Gemini 4 Carbon and Argon (no minimal)", () => {
    expect(getThinkingLevels("gemini", "gemini-4-carbon")).toEqual(["low", "medium", "high"]);
    expect(getThinkingLevels("gemini", "gemini-4-argon-high")).toEqual(["low", "medium", "high"]);
  });

  it("adds xhigh for Gemini 4 Hydrogen and Neon", () => {
    expect(getThinkingLevels("antigravity", "gemini-4-hydrogen-high")).toEqual(["low", "medium", "high", "xhigh"]);
    expect(getThinkingLevels("antigravity", "gemini-4-neon")).toEqual(["low", "medium", "high", "xhigh"]);
  });

  it("gives Antigravity Claude 5.5 low/medium/high/max", () => {
    expect(getThinkingLevels("antigravity", "claude-sonnet-5-5")).toEqual(["low", "medium", "high", "max"]);
    expect(getThinkingLevels("antigravity", "claude-opus-5-5-max")).toEqual(["low", "medium", "high", "max"]);
  });

  it("includes max for Codex GPT-6 models", () => {
    expect(getThinkingLevels("codex", "gpt-6.1-terra")).toContain("max");
  });
});
