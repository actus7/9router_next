// TTS formats ported from freellmapi: Speechify (JSON, base64 audio), Rime (WAV per host), AWS Polly (SigV4).
import { responseToBase64, throwUpstreamError } from "./_base";
import { signAwsRequest } from "./awsSigV4";

interface FormatParams {
  baseUrl: string;
  apiKey?: string;
  text: string;
  modelId?: string;
  voiceId?: string;
  providerSpecificData?: Record<string, unknown>;
}

type FormatResult = { base64: string; format: string };

const SPEECHIFY_VERSION = "2026-09-08";
const SPEECHIFY_DEFAULT_VOICE = "alec";
const RIME_HOSTS: Record<string, string> = { coda: "https://coda.api.rime.ai/", mistv3: "https://mist.api.rime.ai/" };
const POLLY_ENGINES = new Set(["standard", "neural", "long-form", "generative"]);
const POLLY_DEFAULT_REGION = "us-east-1";
const POLLY_DEFAULT_VOICE = "Joanna";

// Speechify: POST {model, input, voice_id, audio_format} → {audio_data: base64, audio_format}
async function speechify({ baseUrl, apiKey, text, modelId, voiceId }: FormatParams): Promise<FormatResult> {
  const res = await fetch(baseUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}`, "Speechify-Version": SPEECHIFY_VERSION },
    body: JSON.stringify({ model: modelId, input: text, voice_id: voiceId || SPEECHIFY_DEFAULT_VOICE, audio_format: "mp3" }),
  });
  if (!res.ok) await throwUpstreamError(res);
  const data = (await res.json()) as { audio_data?: unknown; audio_format?: unknown };
  if (typeof data.audio_data !== "string" || !data.audio_data || data.audio_format !== "mp3") {
    throw new Error("Speechify returned missing or mismatched audio");
  }
  return { base64: data.audio_data, format: "mp3" };
}

// Rime: POST {text, speaker, lang, samplingRate} to the model's host → binary WAV
async function rime({ apiKey, text, modelId, voiceId }: FormatParams): Promise<FormatResult> {
  const url = RIME_HOSTS[modelId ?? ""];
  if (!url) throw new Error("Unknown Rime speech model");
  if (!text.trim() || text.length > 1000) throw new Error("Rime requires 1–1000 characters per request");
  const speaker = voiceId || (modelId === "coda" ? "celeste" : "cove");
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", Accept: "audio/wav" },
    body: JSON.stringify({ text, speaker, lang: "en", samplingRate: 24000 }),
  });
  if (!res.ok) await throwUpstreamError(res);
  return responseToBase64(res, "wav");
}

// AWS Polly SynthesizeSpeech: the API key is the secret access key; accessKeyId and region come from the connection.
async function awsPolly({ baseUrl, apiKey, text, modelId, voiceId, providerSpecificData }: FormatParams): Promise<FormatResult> {
  const accessKeyId = providerSpecificData?.accessKeyId;
  if (typeof accessKeyId !== "string" || !accessKeyId) throw new Error("AWS Polly requires providerSpecificData.accessKeyId");
  if (!apiKey) throw new Error("AWS Polly requires a secret access key");
  if (!POLLY_ENGINES.has(modelId ?? "")) throw new Error("Unknown AWS Polly engine");
  const region = typeof providerSpecificData?.region === "string" && providerSpecificData.region ? providerSpecificData.region : POLLY_DEFAULT_REGION;
  const url = new URL(baseUrl.replace("{region}", region));
  const body = JSON.stringify({ Engine: modelId, OutputFormat: "mp3", Text: text, VoiceId: voiceId || POLLY_DEFAULT_VOICE });
  const headers = signAwsRequest({
    method: "POST", url, region, service: "polly", accessKeyId, secretAccessKey: apiKey,
    headers: { "content-type": "application/json" }, body,
  });
  const res = await fetch(url.toString(), { method: "POST", headers, body });
  if (!res.ok) await throwUpstreamError(res);
  return responseToBase64(res, "mp3");
}

// Typecast: X-API-KEY, voice ids tc_/uc_ + 24 hex, 2,000 characters per request → WAV.
const TYPECAST_DEFAULT_VOICE = "tc_672c5f5ce59fac2a48faeaee";
async function typecast({ baseUrl, apiKey, text, modelId, voiceId }: FormatParams): Promise<FormatResult> {
  if (!text.trim() || [...text].length > 2000) throw new Error("Typecast requires 1–2000 characters per request");
  const voice = voiceId && /^(?:tc|uc)_[a-f0-9]{24}$/i.test(voiceId) ? voiceId : TYPECAST_DEFAULT_VOICE;
  const res = await fetch(baseUrl, {
    method: "POST",
    headers: { "X-API-KEY": apiKey ?? "", "Content-Type": "application/json", Accept: "audio/wav" },
    body: JSON.stringify({ model: modelId, voice_id: voice, text, prompt: { emotion_type: "preset", emotion_preset: "normal" }, output: { audio_format: "wav" } }),
  });
  if (!res.ok) await throwUpstreamError(res);
  return responseToBase64(res, "wav");
}

// FreeTTS: two steps — generate (JSON with a file id), then download from the
// fixed API host. The response's own audio_url is never followed: the key must
// not go to a provider-chosen URL. Voices are Edge-style neural names.
const FREETTS_BASE = "https://freetts.org";
const FREETTS_DEFAULT_VOICE = "en-US-JennyNeural";
const FILE_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
async function freetts({ apiKey, text, voiceId }: FormatParams): Promise<FormatResult> {
  if (!text.trim() || [...text].length > 1000 || /<\/?speak\b/i.test(text)) throw new Error("FreeTTS requires 1–1000 plain-text characters per request");
  const voice = voiceId && /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z0-9]+Neural$/.test(voiceId) ? voiceId : FREETTS_DEFAULT_VOICE;
  const headers = { "x-api-key": apiKey ?? "" };
  const res = await fetch(`${FREETTS_BASE}/api/v1/tts`, {
    method: "POST",
    redirect: "error",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ text, voice, rate: "+0%", pitch: "+0Hz", output_format: "mp3" }),
  });
  if (!res.ok) await throwUpstreamError(res);
  const meta = (await res.json().catch(() => null)) as { file_id?: unknown; voice?: unknown; downgraded?: unknown; format?: unknown } | null;
  if (!meta || typeof meta.file_id !== "string" || !FILE_ID.test(meta.file_id) || meta.voice !== voice || meta.downgraded === true || meta.format !== "mp3") {
    throw new Error("FreeTTS returned invalid or substituted speech metadata");
  }
  const audio = await fetch(`${FREETTS_BASE}/api/audio/${meta.file_id}`, { headers, redirect: "error" });
  if (!audio.ok) await throwUpstreamError(audio);
  return responseToBase64(audio, "mp3");
}

export const FREELLMAPI_FORMAT_HANDLERS: Record<string, (params: FormatParams) => Promise<FormatResult>> = {
  "speechify-tts": speechify,
  "rime-tts": rime,
  "aws-polly": awsPolly,
  "typecast-tts": typecast,
  "freetts-tts": freetts,
};
