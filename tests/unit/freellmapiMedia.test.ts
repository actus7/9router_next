import { afterEach, describe, expect, it, vi } from "vitest";

import { synthesizeViaConfig } from "@/server/llm-gateway/engine/handlers/ttsProviders/index";

function stubFetch(body: BodyInit, headers: Record<string, string> = {}) {
  const fetchMock = vi.fn(async () => new Response(body, { status: 200, headers }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function stubJson(payload: unknown) {
  return stubFetch(JSON.stringify(payload), { "content-type": "application/json" });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("aws-polly TTS", () => {
  // Regression: registry declares ttsConfig.format "aws-polly" but no handler
  // existed, so synthesizeViaConfig returned null and every request was reported
  // as "does not support TTS via this route".
  it("dispatches to a SigV4-signed Polly SynthesizeSpeech request", async () => {
    const audio = new Uint8Array(256).fill(7);
    const fetchMock = stubFetch(audio, { "content-type": "audio/mpeg" });

    const result = await synthesizeViaConfig("aws-polly", "hello", "neural", {
      apiKey: "fake-secret",
      providerSpecificData: { accessKeyId: "AKIAFAKEEXAMPLE", region: "us-east-1" },
    });

    expect(result).not.toBeNull();
    expect(result?.format).toBe("mp3");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { method: string; headers: Record<string, string>; body: string }];
    expect(url).toBe("https://polly.us-east-1.amazonaws.com/v1/speech");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIAFAKEEXAMPLE\/\d{8}\/us-east-1\/polly\/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
    expect(init.headers["x-amz-date"]).toMatch(/^\d{8}T\d{6}Z$/);
    expect(JSON.parse(init.body)).toEqual({ Engine: "neural", OutputFormat: "mp3", Text: "hello", VoiceId: "Joanna" });
  });
});

describe("speechify TTS", () => {
  it("posts the Speechify body with its version header and returns the base64 MP3", async () => {
    const fetchMock = stubJson({ audio_data: Buffer.from("mp3-bytes").toString("base64"), audio_format: "mp3" });

    const result = await synthesizeViaConfig("speechify", "hello", "simba-3.2", { apiKey: "fake-key" });

    expect(result).toEqual({ base64: Buffer.from("mp3-bytes").toString("base64"), format: "mp3" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { headers: Record<string, string>; body: string }];
    expect(url).toBe("https://api.speechify.ai/v1/audio/speech");
    expect(init.headers["Speechify-Version"]).toBe("2026-09-08");
    expect(init.headers.Authorization).toBe("Bearer fake-key");
    expect(JSON.parse(init.body)).toEqual({ model: "simba-3.2", input: "hello", voice_id: "alec", audio_format: "mp3" });
  });

  it("rejects a response whose audio format differs from the requested one", async () => {
    stubJson({ audio_data: "AAAA", audio_format: "wav" });
    await expect(synthesizeViaConfig("speechify", "hello", "simba-3.2", { apiKey: "fake-key" })).rejects.toThrow(/mismatched audio/);
  });
});

describe("rime TTS", () => {
  it("posts to the coda host with a default speaker and returns WAV", async () => {
    const fetchMock = stubFetch(new Uint8Array(200).fill(1), { "content-type": "audio/wav" });

    const result = await synthesizeViaConfig("rime", "hello", "coda", { apiKey: "fake-key" });

    expect(result?.format).toBe("wav");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { headers: Record<string, string>; body: string }];
    expect(url).toBe("https://coda.api.rime.ai/");
    expect(init.headers.Accept).toBe("audio/wav");
    expect(JSON.parse(init.body)).toEqual({ text: "hello", speaker: "celeste", lang: "en", samplingRate: 24000 });
  });
});

describe("roboflow CLIP embeddings", () => {
  it("builds the embed_text body from the checkpoint and normalizes its vectors", async () => {
    const { getEmbeddingAdapter } = await import("@/server/llm-gateway/engine/handlers/embeddingProviders/index");
    const adapter = getEmbeddingAdapter("roboflow");
    expect(adapter).not.toBeNull();
    const body = adapter!.buildBody("clip/ViT-B-32", { input: ["a cat"] }) as Record<string, unknown>;
    expect(body).toMatchObject({ model_id: "clip/ViT-B-32", clip_version_id: "ViT-B-32", text: ["a cat"] });
    expect(typeof body.id).toBe("string");

    const vector = new Array<number>(512).fill(0.5);
    const out = adapter!.normalize({ resolved_model: { model_id: "clip/ViT-B-32" }, embeddings: [vector] }, "clip/ViT-B-32");
    expect(out).toMatchObject({ object: "list", data: [{ index: 0, embedding: vector }] });
  });

  it("refuses embeddings from a different checkpoint or with the wrong dimensions", async () => {
    const { getEmbeddingAdapter } = await import("@/server/llm-gateway/engine/handlers/embeddingProviders/index");
    const adapter = getEmbeddingAdapter("roboflow")!;
    expect(() => adapter.normalize({ resolved_model: { model_id: "clip/RN50" }, embeddings: [[0.1]] }, "clip/ViT-B-32")).toThrow(/malformed/);
  });
});

describe("speechflow STT", () => {
  it("creates a task with keyId/keySecret headers and returns the finished text", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 10000, taskId: "task-1" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 11000, result: "hello world" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { transcribeSpeechFlow } = await import("@/server/llm-gateway/engine/handlers/sttSpeechflow");

    const out = await transcribeSpeechFlow({ name: "a.wav", type: "audio/wav", arrayBuffer: async () => new ArrayBuffer(8) }, "speechflow-asr", "kid:secret", "en");

    expect(out).toEqual({ text: "hello world" });
    const [createUrl, createInit] = fetchMock.mock.calls[0] as unknown as [string, { headers: Record<string, string>; method: string }];
    expect(createUrl).toBe("https://api.speechflow.io/asr/file/v1/create?lang=en");
    expect(createInit.method).toBe("POST");
    expect(createInit.headers).toEqual({ keyId: "kid", keySecret: "secret" });
    const [queryUrl] = fetchMock.mock.calls[1] as unknown as [string];
    expect(queryUrl).toBe("https://api.speechflow.io/asr/file/v1/query?taskId=task-1&resultType=4");
  });

  it("rejects a key that is not keyId:keySecret before any request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { transcribeSpeechFlow } = await import("@/server/llm-gateway/engine/handlers/sttSpeechflow");
    await expect(transcribeSpeechFlow({ arrayBuffer: async () => new ArrayBuffer(8) }, "speechflow-asr", "no-colon", "en")).rejects.toThrow(/keyId:keySecret/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
