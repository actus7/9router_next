import { describe, expect, it } from "vitest";
import { parseGeminiCliModels } from "@/server/application/use-cases/http/providers/[id]/models/providerModelsParsers";

/**
 * fetchAvailableModels lists plan-gated models too, flagged `disabled` (Gemini 4
 * Carbon answers "available to Ultra plan subscribers"). Offering one only
 * produces a model that fails on every call.
 */
describe("parseGeminiCliModels", () => {
  it("drops disabled and internal models, keeps the callable ones", () => {
    const models = parseGeminiCliModels({
      models: {
        "gemini-4-carbon-disabled": { displayName: "Gemini 4 Carbon", disabled: true },
        "gemini-4-hydrogen-sonar": { supportsThinking: true },
        "tab_flash_lite_preview": { isInternal: true },
      },
    });

    expect(models).toEqual([{ id: "gemini-4-hydrogen-sonar", name: "gemini-4-hydrogen-sonar" }]);
  });
});
