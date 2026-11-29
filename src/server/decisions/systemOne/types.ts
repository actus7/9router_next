import "server-only";

// The public System One contract (`POST /v1/decisions`, `/v1/systemone`): a
// piece of state and typed questions about it, answered with probabilities
// instead of text. Every backend speaks a dialect of this; adapters translate
// to it and back, and `checkAnswers` holds every backend's reply to the same
// rules, so a substituted model or a malformed answer fails over instead of
// reaching the caller. Ported from freellmapi's services/decision.ts.

export type QuestionType = "choice" | "noul" | "score";

export interface Question {
  type: QuestionType;
  instructions: string;
  /** choice: option → description (null allowed); score: ordered level labels. */
  criteria?: Record<string, string | null> | string[];
}

export interface DecisionRequest {
  state: string | Record<string, unknown>;
  questions: Record<string, Question>;
}

export type Answer =
  | { type: "choice"; choice: string; confidence?: number; probabilities?: Record<string, number> }
  | { type: "noul"; noul: number; confidence?: number }
  | { type: "score"; score: number; confidence?: number; probabilities?: Record<string, number> };

export interface DecisionResult {
  answers: Record<string, Answer>;
  usage: { input_tokens: number; output_tokens: number };
}

export class DecisionError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfterMs?: number) {
    super(message);
    this.name = "DecisionError";
  }
}

export const isProbability = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;

export const stateText = (state: unknown): string => (typeof state === "string" ? state : JSON.stringify(state) ?? "");

/** Choice options as a map with every description filled (some backends refuse null). */
export function choiceCriteria(q: Question): Record<string, string> {
  if (!q.criteria || Array.isArray(q.criteria)) throw new DecisionError("choice questions need a criteria map", 400);
  return Object.fromEntries(Object.entries(q.criteria).map(([key, desc]) => [key, desc || key]));
}

export function scoreLevels(q: Question): string[] {
  if (!Array.isArray(q.criteria) || q.criteria.length < 2) throw new DecisionError("score questions need an ordered list of at least two levels", 400);
  return q.criteria;
}

function probabilityMap(value: unknown): Record<string, number> | undefined {
  const entries = Array.isArray(value) ? value.map((p, i) => [String(i), p] as const) : value && typeof value === "object" ? Object.entries(value) : [];
  const kept = entries.filter(([, p]) => isProbability(p)) as Array<[string, number]>;
  return kept.length ? Object.fromEntries(kept) : undefined;
}

/** One backend's raw answer → the canonical shape, or null when it does not answer the question asked. */
export function canonicalAnswer(raw: unknown, q: Question): Answer | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as Record<string, unknown>;
  const confidence = isProbability(a.confidence) ? a.confidence : undefined;
  if (q.type === "noul") {
    const p = a.noul ?? a.probability ?? a.boolean;
    return isProbability(p) ? { type: "noul", noul: p, ...(confidence !== undefined ? { confidence } : {}) } : null;
  }
  const probabilities = probabilityMap(a.probabilities);
  const extra = { ...(confidence !== undefined ? { confidence } : {}), ...(probabilities ? { probabilities } : {}) };
  if (q.type === "choice") {
    const choice = a.choice;
    return typeof choice === "string" && Object.hasOwn(choiceCriteria(q), choice) ? { type: "choice", choice, ...extra } : null;
  }
  const score = a.score;
  const max = scoreLevels(q).length - 1;
  return typeof score === "number" && Number.isFinite(score) && score >= 0 && score <= max ? { type: "score", score, ...extra } : null;
}

/** Every question answered, each in its own type — or the backend failed. */
export function checkAnswers(raw: unknown, body: DecisionRequest, backend: string): Record<string, Answer> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new DecisionError(`${backend} returned no answers`, 502);
  const answers: Record<string, Answer> = {};
  for (const [id, q] of Object.entries(body.questions)) {
    const answer = canonicalAnswer((raw as Record<string, unknown>)[id], q);
    if (!answer) throw new DecisionError(`${backend} returned a missing or invalid answer for "${id}"`, 502);
    answers[id] = answer;
  }
  return answers;
}

export function usageOf(raw: unknown): DecisionResult["usage"] {
  const u = (raw ?? {}) as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return { input_tokens: n(u.input_tokens ?? u.total_input_tokens), output_tokens: n(u.output_tokens ?? u.total_output_tokens) };
}
