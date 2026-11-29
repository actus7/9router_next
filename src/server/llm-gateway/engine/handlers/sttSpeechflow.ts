// SpeechFlow file ASR — create a task (multipart), then poll until the result arrives. Credential is keyId:keySecret.
const BASE_URL = "https://api.speechflow.io/asr/file/v1/";
const CREDENTIAL = /^([A-Za-z0-9_.~-]{1,256}):([A-Za-z0-9_.~-]{1,256})$/;
const DEADLINE_MS = 120_000;
const POLL_INTERVAL_MS = 3_000;
const REQUEST_TIMEOUT_MS = 30_000;
const TASK_ACCEPTED = 10000;
const TASK_PENDING = 11001;
const TASK_DONE = 11000;

interface SpeechFlowFile { type?: string; name?: string; arrayBuffer(): Promise<ArrayBuffer> }
interface SpeechFlowReply { code?: number; taskId?: unknown; result?: unknown }

export async function transcribeSpeechFlow(file: SpeechFlowFile, model: string, token: string | null, language: string): Promise<{ text: string }> {
  const pair = CREDENTIAL.exec(token ?? "");
  if (!pair) throw new Error("SpeechFlow requires keyId:keySecret");
  if (model !== "speechflow-asr") throw new Error("Unknown SpeechFlow model");
  const lang = language.trim().toLowerCase() || "en";
  if (!/^[a-z]{2}$/.test(lang)) throw new Error("SpeechFlow requires a two-letter language code");
  const headers = { keyId: pair[1], keySecret: pair[2] };
  const deadline = Date.now() + DEADLINE_MS;

  async function call(path: string, init: RequestInit): Promise<SpeechFlowReply> {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("SpeechFlow transcription timed out");
    const res = await fetch(BASE_URL + path, {
      ...init, headers, redirect: "error", signal: AbortSignal.timeout(Math.min(remaining, REQUEST_TIMEOUT_MS)),
    });
    if (!res.ok) throw new Error(`SpeechFlow error (${res.status})`);
    return (await res.json()) as SpeechFlowReply;
  }

  const form = new FormData();
  form.set("file", new Blob([await file.arrayBuffer()], { type: file.type || "audio/wav" }), file.name?.replace(/[^a-z0-9._-]/gi, "_").slice(-128) || "audio.wav");
  const job = await call("create?lang=" + lang, { method: "POST", body: form });
  if (job.code !== TASK_ACCEPTED || typeof job.taskId !== "string" || !/^[A-Za-z0-9_-]{1,160}$/.test(job.taskId)) {
    throw new Error("SpeechFlow did not accept the transcription job");
  }
  const query = "query?" + new URLSearchParams({ taskId: job.taskId, resultType: "4" });
  for (;;) {
    const state = await call(query, { method: "GET" });
    if (state.code === TASK_DONE && typeof state.result === "string") return { text: state.result };
    if (state.code !== TASK_PENDING) throw new Error("SpeechFlow returned an unsuccessful or malformed transcription");
    await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}
