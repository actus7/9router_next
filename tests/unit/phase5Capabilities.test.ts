import { describe, expect, it } from "vitest";

import { getCapabilitiesForModel } from "@/server/llm-gateway/engine/providers/capabilities";

describe("Phase 5 model capabilities", () => {
  it("marks Fable 5.2 and 5.1 as adaptive-only, without an off switch", () => {
    for (const id of ["claude-fable-5-2", "claude-fable-5-1"]) {
      expect(getCapabilitiesForModel("claude", id)).toMatchObject({
        thinkingFormat: "claude-adaptive",
        thinkingCanDisable: false,
        contextWindow: 1000000,
        maxOutput: 128000,
      });
    }
  });

  it("gives Haiku 5.5 adaptive thinking with 1M context and 128K output", () => {
    expect(getCapabilitiesForModel("claude", "claude-haiku-5-5")).toMatchObject({
      thinkingFormat: "claude-adaptive",
      contextWindow: 1000000,
      maxOutput: 128000,
    });
  });

  it("reads Kimi K3.1 Pro ids without the kimi- prefix as K3 with 1M context", () => {
    for (const id of ["k3.1-pro", "k3.1-pro-highspeed"]) {
      expect(getCapabilitiesForModel("kimi", id)).toMatchObject({
        vision: true,
        videoInput: true,
        thinkingFormat: "kimi",
        thinkingCanDisable: false,
        contextWindow: 1048576,
        maxOutput: 131072,
      });
    }
  });

  it("gives Nemotron 3 Ultra tool calling and a 1M window", () => {
    expect(getCapabilitiesForModel("nvidia", "nvidia/nemotron-3-ultra-550b-a55b")).toMatchObject({
      tools: true,
      contextWindow: 1000000,
    });
  });

  it("gives Mistral Large latest/4 ids a 1M window", () => {
    for (const id of ["mistral-large-latest", "mistral-large-4", "mistral-large-4-0"]) {
      expect(getCapabilitiesForModel("mistral", id)).toMatchObject({ vision: true, contextWindow: 1048576 });
    }
  });

  it("gives Gemini 4 Hydrogen a 1M window, 64K output and no thinking off switch", () => {
    expect(getCapabilitiesForModel("antigravity", "gemini-4-hydrogen-high")).toMatchObject({
      thinkingFormat: "gemini-level",
      thinkingCanDisable: false,
      contextWindow: 1048576,
      maxOutput: 65536,
      audioInput: true,
      videoInput: true,
    });
  });

  it("gives other Gemini 4 models the gemini-4 pattern: 1M window, no thinking off switch", () => {
    expect(getCapabilitiesForModel("gemini", "gemini-4-carbon")).toMatchObject({
      thinkingFormat: "gemini-level",
      thinkingCanDisable: false,
      contextWindow: 1048576,
      maxOutput: 65536,
    });
  });
});
