import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resolveInputType, DEFAULT_INPUT_TYPE } from "@/server/llm-gateway/engine/config/embeddingParams";
import { getModelDeclaredParams, getModelType } from "@/server/llm-gateway/engine/config/providerModels";
import { handleEmbeddingsCore } from "@/server/llm-gateway/engine/handlers/embeddingsCore";
import REGISTRY from "@/server/llm-gateway/engine/providers/registry/index";

// Loosely typed view of a JSON-shaped result: tests read nested fields.
type Loose = string & { [key: string]: Loose } & Loose[];

/**
 * NVIDIA's asymmetric embedding models answer HTTP 400 when `input_type` is
 * missing, and a wrong value silently degrades retrieval. The symmetric
 * nvclip takes no such field and must not receive one.
 */

const ASYMMETRIC = "nvidia/nemotron-3.5-embed-8b";
const SYMMETRIC = "nvidia/nvclip";

describe("resolveInputType", () => {
  it("returns null for a model that declares no input_type", () => {
    expect(resolveInputType([], "passage")).toBeNull();
    expect(resolveInputType(undefined, "passage")).toBeNull();
  });

  it("keeps an accepted value, ignoring case and surrounding spaces", () => {
    expect(resolveInputType(["input_type"], "passage")).toBe("passage");
    expect(resolveInputType(["input_type"], " QUERY ")).toBe("query");
  });

  it("falls back to the default for an empty, unknown or non-string value", () => {
    expect(resolveInputType(["input_type"], undefined)).toBe(DEFAULT_INPUT_TYPE);
    expect(resolveInputType(["input_type"], "document")).toBe(DEFAULT_INPUT_TYPE);
    expect(resolveInputType(["input_type"], 7)).toBe(DEFAULT_INPUT_TYPE);
  });
});

describe("NVIDIA embedding registry", () => {
  it("declares input_type on the asymmetric models", () => {
    expect(getModelDeclaredParams("nvidia", ASYMMETRIC)).toEqual(["input_type"]);
    expect(getModelType("nvidia", ASYMMETRIC)).toBe("embedding");
  });

  it("leaves nvclip without params and keeps it an embedding", () => {
    expect(getModelDeclaredParams("nvidia", SYMMETRIC)).toBeUndefined();
    expect(getModelType("nvidia", SYMMETRIC)).toBe("embedding");
  });

  it("no longer carries the deleted nv-embedqa-e5-v5 override", () => {
    expect(getModelType("nvidia", "nvidia/nv-embedqa-e5-v5")).toBeNull();
  });
});

describe("NVIDIA transport quirks", () => {
  it("drops client_metadata, which NIM rejects with 400", () => {
    const nvidia = (REGISTRY as Array<Record<string, Loose>>).find((entry) => entry.id === "nvidia");

    expect(nvidia?.transport.quirks?.dropClientMetadata).toBe(true);
  });
});

describe("handleEmbeddingsCore input_type passthrough (nvidia)", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ data: [{ embedding: [0.1], index: 0 }], usage: { prompt_tokens: 1, total_tokens: 1 } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const sentBody = (): Record<string, unknown> => JSON.parse(String(fetchMock.mock.calls[0][1].body));

  it("sends the client's input_type for an asymmetric model", async () => {
    await handleEmbeddingsCore({
      body: { input: "hello", input_type: "passage" },
      modelInfo: { provider: "nvidia", model: ASYMMETRIC },
      credentials: { apiKey: "nv-key" },
    });

    expect(sentBody()).toMatchObject({ model: ASYMMETRIC, input: "hello", input_type: "passage" });
  });

  it("defaults input_type to query when the client sends none", async () => {
    await handleEmbeddingsCore({
      body: { input: "hello" },
      modelInfo: { provider: "nvidia", model: ASYMMETRIC },
      credentials: { apiKey: "nv-key" },
    });

    expect(sentBody().input_type).toBe("query");
  });

  it("keeps the body of a symmetric model byte-identical: no input_type", async () => {
    await handleEmbeddingsCore({
      body: { input: "hello", input_type: "passage" },
      modelInfo: { provider: "nvidia", model: SYMMETRIC },
      credentials: { apiKey: "nv-key" },
    });

    expect(sentBody()).not.toHaveProperty("input_type");
  });
});
