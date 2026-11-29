import { describe, expect, it } from "vitest";

import { buildProviderModelEntries } from "@/server/application/use-cases/http/v1/models/modelsListProviderEntries";
import type { ProviderContext } from "@/server/application/use-cases/http/v1/models/modelsListTypes";

function ctxFor(providerId: string, alias: string): ProviderContext {
  return {
    providerId,
    outputAlias: alias,
    staticAlias: alias,
    rawModelIds: [],
    staticModelKindById: new Map(),
    liveModelKindById: new Map(),
    liveCapabilitiesById: new Map(),
  };
}

function entriesFor(providerId: string, alias: string, ids: string[]) {
  return buildProviderModelEntries(ctxFor(providerId, alias), ids, new Map(), ["llm"], () => false);
}

describe("/v1/models thinking_levels", () => {
  it("publishes the selectable reasoning levels of a reasoning model", () => {
    const [entry] = entriesFor("claude", "cc", ["claude-fable-5-2"]);
    expect(entry.thinking_levels).toEqual(["low", "medium", "high", "max"]);
  });

  it("omits thinking_levels for a model without reasoning", () => {
    const [entry] = entriesFor("openai", "openai", ["gpt-4o"]);
    expect(entry).not.toHaveProperty("thinking_levels");
  });
});
