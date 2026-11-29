import { describe, expect, it } from "vitest";

import REGISTRY from "@/server/llm-gateway/engine/providers/registry/index";

type Entry = Record<string, unknown>;

function providerById(id: string): Entry {
  const found = (REGISTRY as Entry[]).find((entry) => entry.id === id);
  if (!found) throw new Error(`provider ${id} not in registry`);
  return found;
}

describe("Phase 5 registry overrides", () => {
  it("maps Antigravity Gemini 4 and Claude 5.5 tiers to their upstream level suffixes", () => {
    const overrides = providerById("antigravity").modelOverrides as Record<string, Record<string, unknown>>;
    expect(overrides["gemini-4-hydrogen-high"]).toEqual({ upstreamModelId: "gemini-4-hydrogen-high(high)" });
    expect(overrides["gemini-4-carbon-low"]).toEqual({ upstreamModelId: "gemini-4-carbon-low(low)" });
    expect(overrides["gemini-4-neon-xhigh"]).toEqual({ upstreamModelId: "gemini-4-neon-xhigh(xhigh)" });
    expect(overrides["claude-opus-5-5-max"]).toEqual({ upstreamModelId: "claude-opus-5-5-max(max)" });
    expect(overrides["claude-sonnet-5-5"]).toEqual({ upstreamModelId: "claude-sonnet-5-5-medium(medium)" });
  });

  it("maps Codex GPT-6.2 extended-context ids to their base upstream models", () => {
    const overrides = providerById("codex").modelOverrides as Record<string, Record<string, unknown>>;
    expect(overrides["gpt-6.2-sol[1m]"]).toMatchObject({ upstreamModelId: "gpt-6.2-sol" });
    expect(overrides["gpt-6.2-astra[1m]"]).toMatchObject({ upstreamModelId: "gpt-6.2-astra" });
  });

  it("drops the retired mimo-v2-tts override and declares the MiMo ASR model as STT", () => {
    const overrides = providerById("xiaomi-tokenplan").modelOverrides as Record<string, Record<string, unknown>>;
    expect(overrides["mimo-v2-tts"]).toBeUndefined();
    expect(overrides["mimo-v2.5-asr"]).toEqual({ kind: "stt", params: ["language"] });
  });

  it("gives Alibaba Token Plan a Claude transport beside the OpenAI one", () => {
    const transports = providerById("alitp-intl").transports as Array<Record<string, unknown>>;
    expect(transports.map((t) => t.format)).toEqual(["claude", "openai"]);
    expect(transports[0].baseUrl).toBe("https://token-plan.ap-southeast-1.maas.aliyuncs.com/apps/anthropic/v1/messages");
  });
});
