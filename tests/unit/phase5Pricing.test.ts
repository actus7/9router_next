import { describe, expect, it } from "vitest";

import { getPricingForModel } from "@/server/llm-gateway/engine/providers/pricing";

describe("Phase 5 pricing rows", () => {
  it("prices Claude Fable 5.2 and 5.1 on their own rows, not the claude-* fallback", () => {
    expect(getPricingForModel("claude", "claude-fable-5-2")).toMatchObject({ input: 8, output: 40 });
    expect(getPricingForModel("claude", "claude-fable-5-1")).toMatchObject({ input: 10, output: 50 });
  });

  it("prices Claude Haiku 5.5 at $0.10 / $0.50", () => {
    expect(getPricingForModel("claude", "claude-haiku-5-5")).toMatchObject({ input: 0.1, output: 0.5 });
  });

  it("prices Opus 5.5 and Sonnet 5.5 without a tier at their own rate, not the claude-* fallback", () => {
    expect(getPricingForModel("claude", "claude-opus-5-5")).toMatchObject({ input: 4, output: 20 });
    expect(getPricingForModel("claude", "claude-sonnet-5-5")).toMatchObject({ input: 2, output: 10 });
  });

  it("prices the Antigravity -max tiers of Opus 5.5 and Sonnet 5.5", () => {
    expect(getPricingForModel("antigravity", "claude-opus-5-5-max")).toMatchObject({ input: 4, output: 20 });
    expect(getPricingForModel("antigravity", "claude-sonnet-5-5-max")).toMatchObject({ input: 2, output: 10 });
  });

  it("prices Gemini 4 Hydrogen at $1.50 / $7.50 ahead of the generic gemini-4-* row", () => {
    expect(getPricingForModel("gemini", "gemini-4-hydrogen-high")).toMatchObject({ input: 1.5, output: 7.5 });
    expect(getPricingForModel("gemini", "gemini-4-hydrogen")).toMatchObject({ input: 1.5, output: 7.5 });
  });

  it("prices other Gemini 4 models at $2 / $10 through the gemini-4-* pattern", () => {
    expect(getPricingForModel("gemini", "gemini-4-carbon-high")).toMatchObject({ input: 2, output: 10 });
    expect(getPricingForModel("gemini", "gemini-4-neon")).toMatchObject({ input: 2, output: 10 });
  });
});
