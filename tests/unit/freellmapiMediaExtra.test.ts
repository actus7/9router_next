import { afterEach, describe, expect, it, vi } from "vitest";

import { FORMAT_HANDLERS } from "@/server/llm-gateway/engine/handlers/ttsProviders/genericFormats";
import { getEmbeddingAdapter } from "@/server/llm-gateway/engine/handlers/embeddingProviders";
import { AI_PROVIDERS } from "@/shared/constants/providers";

type Call = [string, RequestInit];
const audio = () => new Response(new Uint8Array(256).fill(7), { status: 200 });

describe("Typecast, FreeTTS and Pinecone (ported from freellmapi)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("are registered with their TTS format / embedding adapter", () => {
    expect((AI_PROVIDERS.typecast.ttsConfig as { format: string }).format).toBe("typecast-tts");
    expect((AI_PROVIDERS.freetts.ttsConfig as { format: string }).format).toBe("freetts-tts");
    expect(AI_PROVIDERS.pinecone.serviceKinds).toContain("embedding");
    expect(getEmbeddingAdapter("pinecone")).not.toBeNull();
  });

  it("Typecast sends X-API-KEY and falls back to the default voice for a non-Typecast voice id", async () => {
    const fetchMock = vi.fn(async () => audio());
    vi.stubGlobal("fetch", fetchMock);
    const out = await FORMAT_HANDLERS["typecast-tts"]({ baseUrl: "https://api.typecast.ai/v1/text-to-speech", apiKey: "tk", text: "hello", modelId: "ssfm-v31", voiceId: "alloy" });
    const [, init] = fetchMock.mock.calls[0] as unknown as Call;
    expect((init.headers as Record<string, string>)["X-API-KEY"]).toBe("tk");
    expect(JSON.parse(String(init.body))).toMatchObject({ model: "ssfm-v31", voice_id: "tc_672c5f5ce59fac2a48faeaee", output: { audio_format: "wav" } });
    expect(out.format).toBe("wav");
  });

  it("FreeTTS generates, then downloads from its own host by file id — never from a returned URL", async () => {
    const fileId = "0f8fad5b-d9cb-469f-a165-70867728950e";
    const fetchMock = vi.fn(async (url: string) => url.endsWith("/api/v1/tts")
      ? new Response(JSON.stringify({ file_id: fileId, voice: "en-US-JennyNeural", format: "mp3", downgraded: false, audio_url: "https://evil.example/steal" }))
      : audio());
    vi.stubGlobal("fetch", fetchMock);
    await FORMAT_HANDLERS["freetts-tts"]({ baseUrl: "", apiKey: "fk", text: "hello" });
    expect(fetchMock.mock.calls.map((c) => (c as unknown as Call)[0])).toEqual(["https://freetts.org/api/v1/tts", `https://freetts.org/api/audio/${fileId}`]);
  });

  it("FreeTTS refuses a substituted voice", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ file_id: "0f8fad5b-d9cb-469f-a165-70867728950e", voice: "en-GB-Other", format: "mp3" }))));
    await expect(FORMAT_HANDLERS["freetts-tts"]({ baseUrl: "", apiKey: "fk", text: "hi" })).rejects.toThrow(/substituted/);
  });

  it("Pinecone: Api-Key + version header, object inputs, data[].values out", () => {
    const adapter = getEmbeddingAdapter("pinecone")!;
    expect(adapter.buildHeaders({ apiKey: "pk" })).toMatchObject({ "Api-Key": "pk", "X-Pinecone-API-Version": expect.any(String) });
    expect(adapter.buildBody("llama-text-embed-v2", { input: ["a", "b"] })).toMatchObject({ inputs: [{ text: "a" }, { text: "b" }] });
    const out = adapter.normalize({ data: [{ values: [0.1, 0.2] }], usage: { total_tokens: 4 } }, "llama-text-embed-v2");
    expect(out).toMatchObject({ data: [{ index: 0, embedding: [0.1, 0.2] }], usage: { total_tokens: 4 } });
    expect(() => adapter.normalize({ data: [{}] }, "m")).toThrow(/malformed/);
  });
});
