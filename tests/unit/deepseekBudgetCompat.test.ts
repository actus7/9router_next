/**
 * vLLM/SGLang-style openai-compatible nodes serving DeepSeek validate
 * thinking.budget_tokens; the DeepSeek branch replaced an explicit client
 * budget with a bare `{type:"enabled"}` and those hosts 400'd. First-party
 * DeepSeek ignores the field and keeps the bare marker (decolua/9router
 * 626a068, #5108).
 */
import { describe, expect, it } from "vitest";
import { applyThinking } from "@/server/llm-gateway/engine/translator/concerns/thinkingUnified";

const body = () => ({ model: "deepseek-v4-pro", messages: [{ role: "user", content: "x" }], thinking: { type: "enabled", budget_tokens: 4096 } });

describe("explicit DeepSeek thinking budget", () => {
  it("survives on a dynamic openai-compatible node", () => {
    expect(applyThinking("openai", "deepseek-v4-pro", body(), "openai-compatible-vllm").thinking).toEqual({ type: "enabled", budget_tokens: 4096 });
  });

  it("stays a bare marker on first-party DeepSeek", () => {
    expect(applyThinking("openai", "deepseek-v4-pro", body(), "deepseek").thinking).toEqual({ type: "enabled" });
  });
});
