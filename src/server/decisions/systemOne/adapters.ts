import "server-only";

import {
  DecisionError,
  checkAnswers,
  choiceCriteria,
  isProbability,
  scoreLevels,
  stateText,
  usageOf,
  type Answer,
  type DecisionRequest,
  type DecisionResult,
  type Question,
} from "./types";

// One adapter per System One backend. Each translates the canonical request to
// the backend's dialect and its reply back through `checkAnswers`. Contracts
// from freellmapi's services/decision.ts (2026-11-28); HAL-X, AI SENSE and
// Tanod re-checked live that day.

export interface Credential {
  apiKey: string;
  accountId?: string;
}

export type Adapter = (cred: Credential | null, modelId: string, body: DecisionRequest, signal?: AbortSignal) => Promise<DecisionResult>;

const TIMEOUT_MS = 30_000;

function retryAfterMs(response: Response): number | undefined {
  const seconds = Number(response.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
}

/** POST JSON; a non-2xx becomes a DecisionError with the status (never the body: some echo credentials). */
async function post(backend: string, url: string, headers: Record<string, string>, payload: unknown, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const response = await fetch(url, {
    method: "POST",
    redirect: "error",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(payload),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw new DecisionError(`${backend} answered HTTP ${response.status}`, response.status, retryAfterMs(response));
  }
  const json = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!json || typeof json !== "object") throw new DecisionError(`${backend} returned a non-JSON body`, 502);
  if (json.error) throw new DecisionError(`${backend} returned an error`, 502);
  return json;
}

const bearer = (cred: Credential | null): Record<string, string> => {
  if (!cred?.apiKey) throw new DecisionError("missing credential", 401);
  return { authorization: `Bearer ${cred.apiKey}` };
};

/** Backends that speak System One's own body: { model, state, questions } → { answers, usage }. */
const systemOneShaped = (backend: string, url: string, requireModel = false): Adapter => async (cred, modelId, body, signal) => {
  const json = await post(backend, url, bearer(cred), { model: modelId, state: body.state, questions: body.questions }, signal);
  if (requireModel && json.model !== modelId) throw new DecisionError(`${backend} answered with a different model`, 502);
  return { answers: checkAnswers(json.answers, body, backend), usage: usageOf(json.usage) };
};

/** Named-question dialect (BlockRun, SilvR): `input` + an array of { name, type, ... }. */
function namedAnswers(raw: unknown, body: DecisionRequest, backend: string): Record<string, Answer> {
  if (!Array.isArray(raw)) throw new DecisionError(`${backend} returned no answers`, 502);
  const byName: Record<string, unknown> = {};
  for (const item of raw as Array<Record<string, unknown>>) {
    if (!item || typeof item.name !== "string" || Object.hasOwn(byName, item.name)) throw new DecisionError(`${backend} returned a duplicate or unnamed answer`, 502);
    const q = body.questions[item.name];
    if (!q) throw new DecisionError(`${backend} answered a question nobody asked`, 502);
    if (item.type === "predicate") byName[item.name] = { noul: item.probability };
    else {
      const probabilities = Array.isArray(item.probabilities)
        ? Object.fromEntries((item.probabilities as Array<{ value?: unknown; probability?: unknown }>).map((p) => [String(p.value), p.probability]))
        : undefined;
      byName[item.name] = { ...item, probabilities };
    }
  }
  return checkAnswers(byName, body, backend);
}

const cloudflare: Adapter = async (cred, modelId, body, signal) => {
  if (!cred?.accountId) throw new DecisionError("Cloudflare needs the account ID on the connection", 401);
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cred.accountId)}/ai/run/${modelId}`;
  // Workers AI selects the Clef variant with a short name inside the body.
  const json = await post("cloudflare", url, bearer(cred), { model: modelId.split("/").pop(), state: body.state, questions: body.questions }, signal);
  const result = json.result as Record<string, unknown> | undefined;
  if (json.success === false || !result) throw new DecisionError("cloudflare returned no result", 502);
  return { answers: checkAnswers(result.answers, body, "cloudflare"), usage: usageOf(result.usage) };
};

// Gemini Decisions takes `input` (not `state`) and reports total_input_tokens.
const google: Adapter = async (cred, modelId, body, signal) => {
  if (!cred?.apiKey) throw new DecisionError("missing credential", 401);
  const json = await post("google", "https://generativelanguage.googleapis.com/v1beta/decisions", { "x-goog-api-key": cred.apiKey }, {
    model: modelId, input: stateText(body.state), questions: body.questions,
  }, signal);
  if (json.model !== undefined && json.model !== modelId) throw new DecisionError("google answered with a different model", 502);
  return { answers: checkAnswers(json.answers, body, "google"), usage: usageOf(json.usage) };
};

const blockrun: Adapter = async (cred, modelId, body, signal) => {
  const questions = Object.entries(body.questions).map(([name, q]) => {
    if (q.type === "noul") return { name, type: "predicate", instructions: q.instructions };
    if (q.type === "choice") return { name, type: "choice", instructions: q.instructions, choices: Object.entries(choiceCriteria(q)).map(([value, description]) => ({ value, description })) };
    return { name, type: "score", instructions: q.instructions, levels: scoreLevels(q).map((description, i) => ({ label: String(i), description })) };
  });
  const json = await post("blockrun", "https://api.blockrun.ai/v1/decisions", bearer(cred), { model: modelId, input: stateText(body.state), questions }, signal);
  if (![modelId, `openai/${modelId}`].includes(String(json.model))) throw new DecisionError("blockrun answered with a different model", 502);
  return { answers: namedAnswers(json.answers, body, "blockrun"), usage: usageOf(json.usage) };
};

// SilvR's tested route only answers yes/no predicates.
const silvr: Adapter = async (cred, modelId, body, signal) => {
  const questions = Object.entries(body.questions).map(([name, q]) => {
    if (q.type !== "noul") throw new DecisionError("SilvR answers only noul (yes/no) questions", 400);
    return { name, type: "predicate", instructions: q.instructions };
  });
  const json = await post("silvr", "https://api.silvrai.net/v1/decisions", bearer(cred), { model: modelId, input: stateText(body.state), questions }, signal);
  if (json.model !== modelId) throw new DecisionError("silvr answered with a different model", 502);
  return { answers: namedAnswers(json.answers, body, "silvr"), usage: usageOf(json.usage) };
};

// HAL-X calls the question text `question`. Keyless: 200 decisions/minute/IP.
const halx: Adapter = async (_cred, modelId, body, signal) => {
  const questions = Object.fromEntries(Object.entries(body.questions).map(([id, q]) => [id, {
    type: q.type, question: q.instructions, ...(q.criteria === undefined ? {} : { criteria: q.criteria }),
  }]));
  const json = await post("halx", "https://api.hal-x.ai/v1/systemone", {}, { model: modelId, state: body.state, questions }, signal);
  return { answers: checkAnswers(json.answers, body, "halx"), usage: usageOf(json.usage) };
};

// AI SENSE: state must be an object, yes/no needs criteria {true,false}, choice descriptions non-empty.
function aisenseQuestion(q: Question): Record<string, unknown> {
  if (q.type === "noul") return { type: "noul", instructions: q.instructions, criteria: { true: "yes", false: "no" } };
  if (q.type === "choice") return { type: "choice", instructions: q.instructions, criteria: choiceCriteria(q) };
  return { type: "score", instructions: q.instructions, criteria: scoreLevels(q) };
}

const aisense: Adapter = async (_cred, modelId, body, signal) => {
  const state = typeof body.state === "string" ? { message: body.state } : body.state;
  const questions = Object.fromEntries(Object.entries(body.questions).map(([id, q]) => [id, aisenseQuestion(q)]));
  const json = await post("aisense", "https://aisenseapi.com/services/v1/decide", {}, { model: modelId, state, questions }, signal);
  return { answers: checkAnswers(json.answers, body, "aisense"), usage: usageOf(json.usage) };
};

// Tanod: a zero-shot NLI classifier, so one choice question about text. The free tier is opt-in per call.
const tanod: Adapter = async (_cred, _modelId, body, signal) => {
  const entries = Object.entries(body.questions);
  const [id, q] = entries[0] ?? [];
  if (entries.length !== 1 || !q || q.type !== "choice" || typeof body.state !== "string") {
    throw new DecisionError("Tanod takes exactly one choice question about a text state", 400);
  }
  const options = Object.entries(choiceCriteria(q));
  const labels = options.map(([key, desc]) => (desc === key ? key : `${key}: ${desc}`));
  const json = await post("tanod", "https://tanod.dev/v1/classify/zero-shot", { "X-Tanod-Free": "1" }, {
    text: body.state, labels, hypothesis_template: "This text is {}.", multi_label: true,
  }, signal);
  const scores = new Map((Array.isArray(json.labels) ? json.labels : []).map((l: { label?: unknown; score?: unknown }) => [l.label, l.score]));
  const ranked = options.map(([key], i) => [key, scores.get(labels[i])] as const).filter((r): r is readonly [string, number] => isProbability(r[1]));
  const total = ranked.reduce((sum, [, s]) => sum + s, 0);
  if (ranked.length !== options.length || total <= 0) throw new DecisionError("tanod returned no label evidence", 502);
  ranked.sort((a, b) => b[1] - a[1]);
  const answer: Answer = { type: "choice", choice: ranked[0][0], confidence: ranked[0][1], probabilities: Object.fromEntries(ranked.map(([k, s]) => [k, s / total])) };
  return { answers: { [id as string]: answer }, usage: { input_tokens: 0, output_tokens: 0 } };
};

export const ADAPTERS: Record<string, Adapter> = {
  cloudflare,
  google,
  openrouter: systemOneShaped("openrouter", "https://openrouter.ai/api/alpha/decisions"),
  blockrun,
  nutrient: systemOneShaped("nutrient", "https://api.nutrient.io/ai/v1/systemone"),
  silvr,
  apinex: systemOneShaped("apinex", "https://api.apinex.bond/v1/decisions", true),
  beatapi: systemOneShaped("beatapi", "https://api.beatapi.io/v1/systemone", true),
  halx,
  aisense,
  tanod,
};
