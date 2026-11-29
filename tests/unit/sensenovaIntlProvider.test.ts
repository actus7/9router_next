import { describe, expect, it } from "vitest";

import REGISTRY from "@/server/llm-gateway/engine/providers/registry/index";
import { PROVIDER_MODELS_CONFIG } from "@/server/application/use-cases/http/providers/[id]/models/providerModelsConfig";

// Loosely typed view of a JSON-shaped result: tests read nested fields.
type Loose = string & { [key: string]: Loose } & Loose[];

type Entry = Record<string, Loose>;

const findProvider = (id: string): Entry | undefined =>
  (REGISTRY as Entry[]).find((entry) => entry.id === id);

/**
 * SenseNova has two sites and their keys do not cross: token.sensenova.cn
 * answers 401 to an international key. The international site is its own
 * provider with its own host, and its catalogue comes from its own /v1/models.
 */
describe("SenseNova (Intl) provider", () => {
  it("is registered with the international host, not the China one", () => {
    const provider = findProvider("sensenova-intl");

    expect(provider).toBeDefined();
    expect(provider?.transport.baseUrl).toBe("https://token.sensenova.ai/v1/chat/completions");
    expect(provider?.transport.validateUrl).toBe("https://token.sensenova.ai/v1/models");
  });

  it("gets its catalogue from its own /v1/models, not from a shipped list", () => {
    const provider = findProvider("sensenova-intl");

    expect(provider?.models).toBeUndefined();
    expect(PROVIDER_MODELS_CONFIG["sensenova-intl"]?.url).toBe("https://token.sensenova.ai/v1/models");
  });

  it("leaves the China provider on its own host", () => {
    expect(findProvider("sensenova")?.transport.baseUrl).toBe("https://token.sensenova.cn/v1/chat/completions");
    expect(PROVIDER_MODELS_CONFIG.sensenova?.url).toBe("https://token.sensenova.cn/v1/models");
  });
});
