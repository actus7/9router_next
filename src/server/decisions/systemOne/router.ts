import "server-only";

import { getProviderConnections } from "@/lib/db/repos/connectionsRepo";
import { getSettings } from "@/lib/db/repos/settingsRepo";
import { currentTenantId } from "@/lib/db/tenant";
import { evaluateJev, JEV_MODEL, type JevQuestion } from "@/server/decisions/jev";
import { ADAPTERS, type Credential } from "./adapters";
import { DECISION_MODELS, resolveDecisionModel, type DecisionModel } from "./catalog";
import { DecisionError, choiceCriteria, scoreLevels, type Answer, type DecisionRequest, type DecisionResult } from "./types";

// Routing for `/v1/decisions`: a named model is answered by that model or not
// at all; `auto` walks DECISION_MODELS in order. A backend that rate-limits or
// rejects a key is benched for this account for a while and the chain moves on.

const JEV_TIMEOUT_MS = 20_000;
const COOLDOWN_MS: Record<number, number> = { 401: 60 * 60_000, 402: 12 * 60 * 60_000, 403: 60 * 60_000, 429: 60_000 };

// ponytail: per-process map, like the gateway's own rate limiter; each serverless
// instance learns on its own. Move to the shared cooldown store if that matters.
const cooldowns = new Map<string, number>();

export interface DecisionResponse extends DecisionResult {
  model: string;
  provider: string;
}

export interface DecisionModelListing {
  id: string;
  name: string;
  provider: string;
  keyless: boolean;
  available: boolean;
  quota: string;
}

const cooldownKey = (model: DecisionModel, connectionId: string) => `${currentTenantId()}:${model.backend}:${connectionId}`;

function benched(key: string): boolean {
  const until = cooldowns.get(key);
  if (until && until > Date.now()) return true;
  cooldowns.delete(key);
  return false;
}

function bench(key: string, error: DecisionError): void {
  const ms = error.retryAfterMs ?? COOLDOWN_MS[error.status];
  if (ms) cooldowns.set(key, Date.now() + ms);
}

async function freeFallbackEnabled(): Promise<boolean> {
  return (await getSettings().catch(() => null))?.systemOneFreeFallback === true;
}

async function credentialsFor(model: DecisionModel): Promise<Array<{ id: string; cred: Credential | null }>> {
  if (model.keyless) return [{ id: "keyless", cred: null }];
  if (!model.connection) return [];
  const connections = await getProviderConnections({ provider: model.connection, isActive: true });
  return connections
    .filter((c) => typeof c.apiKey === "string" && c.apiKey.trim())
    .map((c) => ({ id: c.id, cred: { apiKey: String(c.apiKey).trim(), accountId: c.providerSpecificData?.accountId as string | undefined } }));
}

/** Jev's own contract says `boolean` and wants every choice described. */
function toJevQuestions(body: DecisionRequest): Record<string, JevQuestion> {
  return Object.fromEntries(Object.entries(body.questions).map(([id, q]) => {
    if (q.type === "noul") return [id, { type: "boolean", instructions: q.instructions }];
    if (q.type === "choice") return [id, { type: "choice", instructions: q.instructions, criteria: choiceCriteria(q) }];
    return [id, { type: "score", instructions: q.instructions, criteria: scoreLevels(q) }];
  }));
}

async function askJev(body: DecisionRequest): Promise<DecisionResult | null> {
  const answers = await evaluateJev(body.state, toJevQuestions(body), JEV_TIMEOUT_MS, JEV_MODEL);
  if (!answers) return null;
  const canonical: Record<string, Answer> = Object.fromEntries(Object.entries(answers).map(([id, a]) => [id,
    a.type === "boolean" ? { type: "noul", noul: a.probability } : a.type === "choice"
      ? { type: "choice", choice: a.choice, confidence: a.confidence, probabilities: a.probabilities }
      : { type: "score", score: a.score, confidence: a.confidence, probabilities: a.probabilities },
  ]));
  return { answers: canonical, usage: { input_tokens: 0, output_tokens: 0 } };
}

async function tryModel(model: DecisionModel, body: DecisionRequest, pinned: boolean, signal?: AbortSignal): Promise<DecisionResult | null> {
  if (model.backend === "jev") return askJev(body);
  const adapter = ADAPTERS[model.backend];
  if (!adapter) return null;
  for (const { id, cred } of await credentialsFor(model)) {
    const key = cooldownKey(model, id);
    if (benched(key)) continue;
    try {
      return await adapter(cred, model.upstreamModel, body, signal);
    } catch (error) {
      if (!(error instanceof DecisionError)) throw error;
      // The caller's own request is wrong for the model they named: say so.
      if (pinned && error.status === 400) throw error;
      bench(key, error);
    }
  }
  return null;
}

export async function runDecision(body: DecisionRequest, options: { model?: string; signal?: AbortSignal } = {}): Promise<DecisionResponse> {
  const named = options.model && options.model !== "auto" ? options.model : null;
  const free = await freeFallbackEnabled();
  let candidates: DecisionModel[];
  if (named) {
    const model = resolveDecisionModel(named);
    if (!model) throw new DecisionError(`Unknown decision model: ${named}`, 404);
    if (model.keyless && !free) throw new DecisionError(`${named} is keyless and runs only with the free System One fallback on (profile → Decision engine)`, 403);
    candidates = [model];
  } else {
    candidates = DECISION_MODELS.filter((m) => !m.keyless || free);
  }
  for (const model of candidates) {
    const result = await tryModel(model, body, Boolean(named), options.signal);
    if (result) return { model: model.id, provider: model.backend, ...result };
  }
  throw new DecisionError(named ? `${named} could not answer (no usable key, or every key is cooling down)` : "No System One backend could answer: connect a decision provider or turn on the free fallback", 503);
}

export async function listDecisionModels(): Promise<DecisionModelListing[]> {
  const free = await freeFallbackEnabled();
  return Promise.all(DECISION_MODELS.map(async (m) => ({
    id: m.id,
    name: m.name,
    provider: m.backend,
    keyless: Boolean(m.keyless),
    // Jev's availability is its own call to make; say yes and let it answer null.
    available: m.backend === "jev" ? true : m.keyless ? free : (await credentialsFor(m).catch(() => [])).length > 0,
    quota: m.quota,
  })));
}

/** Test hook. */
export function resetDecisionCooldowns(): void {
  cooldowns.clear();
}
