import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import REGISTRY from "@/server/llm-gateway/engine/providers/registry/index";
import elevenlabs, { fetchElevenLabsModels } from "@/server/llm-gateway/engine/handlers/ttsProviders/elevenlabs";
import { handleTtsCore } from "@/server/llm-gateway/engine/handlers/ttsCore";
import { handleSttCore } from "@/server/llm-gateway/engine/handlers/sttCore";
import { buildTtsProviderModels } from "@/server/llm-gateway/engine/config/ttsModels";

// Loosely typed view of registry and JSON shapes: tests read nested fields.
type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const TTS_URL = "https://api.elevenlabs.io/v1/text-to-speech";
const STT_URL = "https://api.elevenlabs.io/v1/speech-to-text";
const AUDIO = new Uint8Array(2048).fill(7);

const audioResponse = () => new Response(AUDIO, { status: 200 });
const errorResponse = (status: number, message: string) =>
  new Response(JSON.stringify({ detail: { message } }), { status, headers: { "Content-Type": "application/json" } });

let fetchSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, "fetch");
});

afterEach(() => {
  fetchSpy.mockRestore();
});

function lastRequest(): { url: string; init: RequestInit; body: Loose } {
  const [url, init] = fetchSpy.mock.calls.at(-1) as [string, RequestInit];
  return { url, init, body: JSON.parse(String(init.body)) };
}

describe("ElevenLabs model catalogue", () => {
  it("offers the current TTS models and not the deprecated ones", () => {
    const ids = (buildTtsProviderModels()["elevenlabs-tts-models"] as Loose[]).map((m) => m.id);

    expect(ids).toEqual(expect.arrayContaining([
      "eleven_v4", "eleven_v4_turbo", "eleven_flash_v2_5", "eleven_flash_v2", "eleven_multilingual_v2", "eleven_v3",
    ]));
    expect(ids).not.toContain("eleven_monolingual_v1");
    expect(ids).not.toContain("eleven_turbo_v2_5");
  });

  it("registers scribe_v3 as a speech-to-text model on a stt-capable entry", () => {
    const entry = REGISTRY.find((e) => e.id === "elevenlabs") as Loose;

    expect(entry.serviceKinds).toEqual(expect.arrayContaining(["tts", "stt"]));
    expect((entry.models as Loose[]).find((m) => m.id === "scribe_v3")).toMatchObject({ kind: "stt" });
    expect(entry.sttConfig).toMatchObject({ format: "elevenlabs-stt", baseUrl: STT_URL });
  });

  it("keeps the live TTS list to speech models and caches it per key for 24h", async () => {
    fetchSpy.mockResolvedValue(new Response(JSON.stringify([
      { model_id: "eleven_v4", name: "Eleven v4", can_do_text_to_speech: true },
      { model_id: "scribe_v3", name: "Scribe", can_do_text_to_speech: false },
      { model_id: "alpha_model", name: "Alpha", can_do_text_to_speech: true, requires_alpha_access: true },
    ]), { status: 200 }));

    const first = await fetchElevenLabsModels("key-live-cache");
    const second = await fetchElevenLabsModels("key-live-cache");

    expect(first).toEqual([{ id: "eleven_v4", name: "Eleven v4", type: "tts" }]);
    expect(second).toBe(first);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect((fetchSpy.mock.calls[0][1] as RequestInit).headers).toMatchObject({ "xi-api-key": "key-live-cache" });
  });

  it("requires a key and throws on upstream errors", async () => {
    await expect(fetchElevenLabsModels("")).rejects.toThrow(/API key required/);

    fetchSpy.mockResolvedValue(new Response("nope", { status: 500 }));
    await expect(fetchElevenLabsModels("key-live-error")).rejects.toThrow(/models fetch failed: 500/);
  });
});

describe("ElevenLabs TTS request", () => {
  it("sends model_id and voice, and does not force voice_settings", async () => {
    fetchSpy.mockResolvedValue(audioResponse());

    await elevenlabs.synthesize("hi", "eleven_v4/voice123", { apiKey: "k" }, "mp3");

    const { url, body } = lastRequest();
    expect(url).toBe(`${TTS_URL}/voice123?output_format=mp3_44100_128`);
    expect(body).toEqual({ text: "hi", model_id: "eleven_v4" });
  });

  it("falls back to flash v2.5 when only a voice id is given", async () => {
    fetchSpy.mockResolvedValue(audioResponse());

    await elevenlabs.synthesize("hi", "voice123", { apiKey: "k" }, "mp3");

    expect(lastRequest().body.model_id).toBe("eleven_flash_v2_5");
  });

  it("maps response_format to output_format and language to language_code", async () => {
    fetchSpy.mockResolvedValue(audioResponse());

    const result = await elevenlabs.synthesize("hi", "eleven_v4/v1", { apiKey: "k" }, "wav", { language: "pt" });

    expect(lastRequest().url).toContain("output_format=wav_24000");
    expect(lastRequest().body.language_code).toBe("pt");
    expect(result.format).toBe("wav");
  });

  it("passes only whitelisted ElevenLabs fields through", async () => {
    fetchSpy.mockResolvedValue(audioResponse());

    await elevenlabs.synthesize("hi", "eleven_v4/v1", { apiKey: "k" }, "mp3", {
      options: { seed: 42, voice_settings: { stability: 0.9 }, evil: "x", apply_text_normalization: "auto" },
    });

    const { body } = lastRequest();
    expect(body).toMatchObject({ seed: 42, voice_settings: { stability: 0.9 }, apply_text_normalization: "auto" });
    expect(body).not.toHaveProperty("evil");
  });

  it("reads the OpenAI-style voice field when the model is a bare eleven_ id", async () => {
    fetchSpy.mockResolvedValue(audioResponse());

    await elevenlabs.synthesize("hi", "eleven_v4", { apiKey: "k" }, "mp3", { options: { voice: "voiceX" } });

    expect(lastRequest().url).toContain("/voiceX?");
    expect(lastRequest().body.model_id).toBe("eleven_v4");
  });

  it("lets a voice inside the model string win over the voice field", async () => {
    fetchSpy.mockResolvedValue(audioResponse());

    await elevenlabs.synthesize("hi", "eleven_v4/voiceA", { apiKey: "k" }, "mp3", { options: { voice: "voiceB" } });

    expect(lastRequest().url).toContain("/voiceA?");
  });

  it("reports request faults (bad voice, model or body) as 400", async () => {
    for (const upstream of [400, 404, 422]) {
      fetchSpy.mockResolvedValueOnce(errorResponse(upstream, "bad voice"));
      const err = (await elevenlabs.synthesize("hi", "eleven_v4/v1", { apiKey: "k" }, "mp3").catch((e: Loose) => e)) as Loose;

      expect(err.status, `upstream ${upstream}`).toBe(400);
      expect(err.message).toBe("bad voice");
    }
  });

  it("passes account-level statuses through so the account can cool down", async () => {
    fetchSpy.mockResolvedValueOnce(errorResponse(429, "slow down"));
    const err = (await elevenlabs.synthesize("hi", "eleven_v4/v1", { apiKey: "k" }, "mp3").catch((e: Loose) => e)) as Loose;

    expect(err.status).toBe(429);
  });

  it("carries the 400 out of handleTtsCore instead of collapsing it into 502", async () => {
    fetchSpy.mockResolvedValueOnce(errorResponse(404, "voice not found"));

    const result = (await handleTtsCore({
      provider: "elevenlabs", model: "eleven_v4/missing", input: "hi",
      credentials: { apiKey: "k" }, responseFormat: "mp3",
    })) as Loose;

    expect(result.success).toBe(false);
    expect(result.status).toBe(400);
  });
});

describe("ElevenLabs STT request", () => {
  function formWith(fields: Record<string, string>): FormData {
    const fd = new FormData();
    fd.append("file", new Blob([AUDIO], { type: "audio/mpeg" }), "clip.mp3");
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    return fd;
  }

  const sttConfig = (REGISTRY.find((e) => e.id === "elevenlabs") as Loose).sttConfig as Record<string, unknown>;

  it("posts multipart to speech-to-text with model_id and the xi-api-key header", async () => {
    fetchSpy.mockResolvedValue(new Response(JSON.stringify({ text: "olá" }), { status: 200 }));

    const result = (await handleSttCore({
      provider: "elevenlabs", model: "scribe_v3", formData: formWith({ language: "pt" }),
      credentials: { apiKey: "stt-key" }, sttConfig,
    })) as Loose;

    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(STT_URL);
    expect((init.headers as Record<string, string>)["xi-api-key"]).toBe("stt-key");
    const sent = init.body as FormData;
    expect(sent.get("model_id")).toBe("scribe_v3");
    expect(sent.get("language_code")).toBe("pt");
    expect(result.success).toBe(true);
    expect(await result.response.json()).toEqual({ text: "olá" });
  });

  it("maps a 4xx from Scribe to 400 so the account is not locked", async () => {
    fetchSpy.mockResolvedValue(errorResponse(422, "unsupported file"));

    const result = (await handleSttCore({
      provider: "elevenlabs", model: "scribe_v3", formData: formWith({}),
      credentials: { apiKey: "stt-key" }, sttConfig,
    })) as Loose;

    expect(result.success).toBe(false);
    expect(result.status).toBe(400);
  });
});
