import "server-only";

// The System One models `/v1/decisions` can route to, in `auto` order: Jev
// first (the platform's own engine), then the keyed backends in freellmapi's
// catalog priority, then the keyless ones — which only run when the account
// opted into `systemOneFreeFallback`, since the state they judge is often a
// user's prompt and they have no account to bind it to.
//
// OpenRouter, APINex and BeatAPI publish no fixed decision roster, so they are
// reachable only by naming a model with their prefix (`openrouter/<id>`), never
// by `auto`.

export interface DecisionModel {
  /** Public id a caller names in `model`. */
  id: string;
  /** Adapter key in ADAPTERS, or "jev" for evaluateJev. */
  backend: string;
  /** The id the backend itself expects. */
  upstreamModel: string;
  name: string;
  /** Provider connection holding the key; absent for keyless backends and Jev. */
  connection?: string;
  keyless?: boolean;
  quota: string;
}

export const JEV_ALIASES = new Set(["jev", "jev-latest", "typesafe-ai/jev"]);

export const DECISION_MODELS: readonly DecisionModel[] = [
  { id: "typesafe-ai/jev", backend: "jev", upstreamModel: "typesafe-ai/jev", name: "Jev (TypeSafe)", quota: "Your TypeSafe key or Vercel AI Gateway; the free OpenCode Jev when the free fallback is on" },
  { id: "@cf/cloudflare/clef-flash", backend: "cloudflare", upstreamModel: "@cf/cloudflare/clef-flash", name: "Clef Flash", connection: "cloudflare-ai", quota: "Workers AI free allowance, 10,000 neurons/day" },
  { id: "@cf/cloudflare/clef", backend: "cloudflare", upstreamModel: "@cf/cloudflare/clef", name: "Clef", connection: "cloudflare-ai", quota: "Shared Workers AI allowance" },
  { id: "@cf/cloudflare/clef-omni", backend: "cloudflare", upstreamModel: "@cf/cloudflare/clef-omni", name: "Clef Omni", connection: "cloudflare-ai", quota: "Shared Workers AI allowance" },
  { id: "google/gemini-decision-1", backend: "google", upstreamModel: "gemini-decision-1", name: "Gemini Decisions", connection: "gemini", quota: "Gemini API key" },
  { id: "blockrun/gpt-6-luna", backend: "blockrun", upstreamModel: "gpt-6-luna", name: "GPT-6 Luna Decisions (BlockRun)", connection: "blockrun", quota: "Free Decisions API with a registered key, hourly limit" },
  { id: "nutrient/nutrient-systemone", backend: "nutrient", upstreamModel: "nutrient-systemone", name: "Nutrient System One", connection: "nutrient", quota: "Nutrient Free plan (turn paid overages off)" },
  { id: "silvr/gemini-decision-1", backend: "silvr", upstreamModel: "gemini-decision-1", name: "Gemini Decisions (SilvR)", connection: "silvr", quota: "$3.50/day shared; yes/no questions only" },
  { id: "halx/THX-01", backend: "halx", upstreamModel: "THX-01", name: "HAL-X THX-01", keyless: true, quota: "Keyless, 200 decisions/minute/IP" },
  { id: "aisense/clef", backend: "aisense", upstreamModel: "clef", name: "AI SENSE clef", keyless: true, quota: "Keyless, 1,000/day and 60/minute per IP" },
  { id: "aisense/nimble", backend: "aisense", upstreamModel: "nimble", name: "AI SENSE nimble", keyless: true, quota: "Keyless, shared with clef" },
  { id: "aisense/tev1", backend: "aisense", upstreamModel: "tev1", name: "AI SENSE tev1", keyless: true, quota: "Keyless, shared with clef" },
  { id: "tanod/nli-deberta-v3-xsmall", backend: "tanod", upstreamModel: "nli-deberta-v3-xsmall", name: "Tanod zero-shot", keyless: true, quota: "Keyless, 5 calls/day/IP; one choice question about text" },
];

/** Prefix-only backends: `<prefix>/<upstream model>` names them; `auto` never does. */
const PASSTHROUGH: Record<string, string> = { openrouter: "openrouter", apinex: "apinex", beatapi: "beatapi" };

/** A model named by the caller → the one entry that may answer it, or null when unknown. */
export function resolveDecisionModel(model: string): DecisionModel | null {
  if (JEV_ALIASES.has(model)) return DECISION_MODELS[0];
  const known = DECISION_MODELS.find((m) => m.id === model);
  if (known) return known;
  const slash = model.indexOf("/");
  const prefix = slash > 0 ? model.slice(0, slash) : "";
  const upstreamModel = model.slice(slash + 1);
  if (!PASSTHROUGH[prefix] || !upstreamModel) return null;
  return { id: model, backend: prefix, upstreamModel, name: model, connection: PASSTHROUGH[prefix], quota: "Your account on the provider" };
}
