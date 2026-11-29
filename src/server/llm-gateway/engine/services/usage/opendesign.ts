/**
 * OpenDesign Go usage — coding-plan credit windows plus the workspace wallet.
 *
 *   GET https://amr-api.open-design.ai/api/v1/workspaces              → workspace list
 *   GET https://amr-api.open-design.ai/api/v1/workspaces/{ws}/billing/preflight
 *   GET https://amr-api.open-design.ai/api/v1/workspaces/{ws}/wallet/balance
 *   Auth: Bearer <controlKey> + x-vela-workspace-id: <ws>
 *
 * WHY a separate credential: the `sk-amr-...` runtime key only reaches the chat
 * transport at amr-link.open-design.ai and returns nothing about quota. Only the
 * `vela_ctrl_...` control-plane key reads amr-api, so the connection carries it
 * in `providerSpecificData.opendesignControlKey`; `apiKey` stays the runtime key.
 *
 * WHY defensive: amr-api is the vendor's internal dashboard API, undocumented for
 * third parties, and its numeric fields are decimal strings. Every read is
 * validated and a failure degrades to a message, never a throw.
 *
 * WHY BigInt: `usedCredits`/`limitCredits` can exceed 2^53, where
 * `Number("9007199254740993")` silently rounds. Parse as BigInt, compute the
 * ratio there, and narrow to Number only once the result is small.
 */

import { proxyAwareFetch } from "../../utils/proxyFetch";
import { parseResetTime, toFiniteNumber } from "./shared";

const API_BASE = "https://amr-api.open-design.ai/api/v1";
const WORKSPACES_URL = `${API_BASE}/workspaces`;
const PLAN = "OpenDesign Go";
// The dashboard polls this on the quota page; it must never hang behind a slow control plane.
const REQUEST_TIMEOUT_MS = 10000;
// Remaining-percentage precision: two decimals survive the BigInt division.
const RATIO_SCALE = 1000000000n;
const RATIO_DIVISOR = 10000000;
const PERCENT_MAX = 100;
const ROUND_TO_CENTS = 100;
// Window duration (seconds) → dashboard row name. Only these two are rendered.
const WINDOW_NAMES: ReadonlyArray<readonly [number, string]> = [
  [18000, "Session (5h)"],
  [604800, "Weekly (7d)"],
];

const MISSING_CONTROL_KEY_MESSAGE =
  "OpenDesign Go: control key not configured. Paste the Control Key (vela_ctrl_...) into the OpenDesign provider settings; the runtime key sk-amr cannot read quota.";

type JsonObject = Record<string, unknown>;

interface GetOutcome {
  ok: boolean;
  body?: JsonObject;
  status?: number;
  error?: string;
}

export interface OpenDesignUsageContext {
  providerSpecificData?: JsonObject;
  proxyOptions?: unknown;
}

export interface QuotaRow {
  used: number;
  total: number;
  remainingPercentage: number;
  resetAt: string | null;
  unlimited: false;
  unit?: string;
}

function authHeaders(controlKey: string, workspaceId: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${controlKey.trim()}`,
    accept: "application/json",
  };
  // The workspace header exists only once the id is known; the list call authenticates with the Bearer alone.
  if (workspaceId) headers["x-vela-workspace-id"] = workspaceId;
  return headers;
}

// One GET under the shared deadline. Returns an outcome instead of throwing so each caller decides
// whether a failure is fatal for it.
async function getJson(url: string, controlKey: string, workspaceId: string | null, proxyOptions: unknown): Promise<GetOutcome> {
  try {
    const response = (await proxyAwareFetch(
      url,
      {
        method: "GET",
        headers: authHeaders(controlKey, workspaceId),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
      proxyOptions as never,
    )) as Response;

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      return {
        ok: false,
        status: response.status,
        error: `HTTP ${response.status}${errText ? `: ${errText.slice(0, 120)}` : ""}`,
      };
    }

    const body = (await response.json().catch(() => null)) as unknown;
    if (!body || typeof body !== "object") {
      return { ok: false, status: response.status, error: "response was not JSON" };
    }
    return { ok: true, body: body as JsonObject };
  } catch (error: unknown) {
    return { ok: false, error: error instanceof Error ? error.message : "request failed" };
  }
}

interface WorkspaceResolution {
  workspaceId: string | null;
  error: string | null;
}

// WHY refuse to guess: a Control Key can see several workspaces (a personal one and a team one).
// Picking the first would render another account's spend under this connection. The connection can
// pin `opendesignWorkspaceId` to choose explicitly.
async function resolveWorkspaceId(controlKey: string, providerSpecificData: JsonObject, proxyOptions: unknown): Promise<WorkspaceResolution> {
  const pinned = providerSpecificData.opendesignWorkspaceId;
  if (typeof pinned === "string" && pinned.trim()) return { workspaceId: pinned.trim(), error: null };

  const result = await getJson(WORKSPACES_URL, controlKey, null, proxyOptions);
  if (!result.ok || !result.body) return { workspaceId: null, error: result.error ?? "unreadable workspace list" };

  const items = Array.isArray(result.body.items) ? (result.body.items as unknown[]) : [];
  const ids = items
    .map((item) => {
      const id = item && typeof item === "object" ? (item as JsonObject).workspaceId : undefined;
      return typeof id === "string" ? id.trim() : "";
    })
    .filter(Boolean);

  if (ids.length === 0) return { workspaceId: null, error: "no workspace found for this Control Key" };
  if (ids.length > 1) {
    return {
      workspaceId: null,
      error: `This Control Key sees ${ids.length} workspaces (${ids.join(", ")}). Pick the account's workspace in the provider settings (providerSpecificData.opendesignWorkspaceId) so another workspace's quota is not shown here.`,
    };
  }
  return { workspaceId: ids[0], error: null };
}

// Every answer must name the workspace it was asked for; a mismatch is treated as a failure.
function workspaceMatches(body: JsonObject | undefined, workspaceId: string): boolean {
  return typeof body?.workspaceId === "string" && body.workspaceId.trim() === workspaceId;
}

// Exact non-negative integer decimal string → BigInt. Anything else is null, so "12.5" never becomes 0.
function parseCredits(value: unknown): bigint | null {
  if (typeof value === "bigint") return value >= 0n ? value : null;
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  return BigInt(trimmed);
}

// Subtract in BigInt first so the numerator stays exact on huge pools; only the final small ratio is a float.
function remainingPercentOf(used: bigint, limit: bigint): number {
  const usedClamped = used > limit ? limit : used;
  const remaining = limit - usedClamped;
  const ratio = Number((remaining * RATIO_SCALE) / limit) / RATIO_DIVISOR;
  return Math.max(0, Math.min(PERCENT_MAX, ratio));
}

// Preflight window → dashboard row. Null when the numbers are absent or the limit is zero: "0 / 0" is noise.
function windowQuota(window: unknown): QuotaRow | null {
  if (!window || typeof window !== "object") return null;
  const w = window as JsonObject;
  const used = parseCredits(w.usedCredits);
  const limit = parseCredits(w.limitCredits);
  if (used === null || limit === null || limit <= 0n) return null;

  return {
    // Narrowed only after the ratio exists; the raw pool sizes may exceed MAX_SAFE_INTEGER.
    used: Number(used),
    total: Number(limit),
    remainingPercentage: Math.round(remainingPercentOf(used, limit) * ROUND_TO_CENTS) / ROUND_TO_CENTS,
    resetAt: parseResetTime(w.resetsAt),
    unlimited: false,
  };
}

function planQuotas(preflight: JsonObject): Record<string, QuotaRow> {
  const codingPlan = preflight.codingPlan as JsonObject | undefined;
  const windows = Array.isArray(codingPlan?.windows) ? (codingPlan?.windows as unknown[]) : [];
  if (codingPlan?.eligible === false || windows.length === 0) return {};

  const quotas: Record<string, QuotaRow> = {};
  for (const [durationSeconds, name] of WINDOW_NAMES) {
    const window = windows.find((w) => w && typeof w === "object" && toFiniteNumber((w as JsonObject).durationSeconds, -1) === durationSeconds);
    const quota = windowQuota(window);
    if (quota) quotas[name] = quota;
  }
  return quotas;
}

// Wallet is money still available: `used` is 0 and the bar sits at 100% with `total` as the remaining amount.
function balanceQuota(body: JsonObject): QuotaRow | null {
  const raw = body.balanceUsd;
  if (typeof raw !== "string" || !raw.trim()) return null;
  const dollars = toFiniteNumber(raw.trim(), NaN);
  if (!Number.isFinite(dollars) || dollars < 0) return null;

  return {
    used: 0,
    total: Math.round(dollars * ROUND_TO_CENTS) / ROUND_TO_CENTS,
    remainingPercentage: PERCENT_MAX,
    resetAt: null,
    unlimited: false,
    unit: "USD",
  };
}

interface ReadResults {
  quotas: Record<string, QuotaRow>;
  errors: string[];
}

async function readQuotas(controlKey: string, workspaceId: string, proxyOptions: unknown): Promise<ReadResults> {
  const ws = encodeURIComponent(workspaceId);
  // Two independent reads on purpose: the wallet is a separate service from the plan ledger.
  const [preflight, balance] = await Promise.all([
    getJson(`${API_BASE}/workspaces/${ws}/billing/preflight`, controlKey, workspaceId, proxyOptions),
    getJson(`${API_BASE}/workspaces/${ws}/wallet/balance`, controlKey, workspaceId, proxyOptions),
  ]);

  const quotas: Record<string, QuotaRow> = {};
  const errors: string[] = [];

  if (!preflight.ok || !preflight.body) {
    errors.push(`preflight: ${preflight.error}`);
  } else if (!workspaceMatches(preflight.body, workspaceId)) {
    errors.push("preflight: workspaceId mismatch");
  } else {
    Object.assign(quotas, planQuotas(preflight.body));
  }

  if (!balance.ok || !balance.body) {
    errors.push(`wallet: ${balance.error}`);
  } else if (!workspaceMatches(balance.body, workspaceId)) {
    errors.push("wallet: workspaceId mismatch");
  } else {
    const quota = balanceQuota(balance.body);
    if (quota) quotas["Balance ($)"] = quota;
  }

  return { quotas, errors };
}

export async function getOpenDesignUsage(ctx: OpenDesignUsageContext = {}): Promise<JsonObject> {
  const providerSpecificData = ctx.providerSpecificData ?? {};
  const controlKey = providerSpecificData.opendesignControlKey;

  // Deliberately explicit: users almost always paste the sk-amr key here, because that is the field the form asks for.
  if (typeof controlKey !== "string" || !controlKey.trim()) {
    return { plan: PLAN, message: MISSING_CONTROL_KEY_MESSAGE };
  }

  try {
    const resolved = await resolveWorkspaceId(controlKey, providerSpecificData, ctx.proxyOptions);
    if (!resolved.workspaceId) {
      return {
        plan: PLAN,
        message: `Unable to resolve the OpenDesign workspace: ${resolved.error}. Check the Control Key (vela_ctrl_...) or set workspaceId manually.`,
      };
    }

    const { quotas, errors } = await readQuotas(controlKey.trim(), resolved.workspaceId, ctx.proxyOptions);
    const rowCount = Object.keys(quotas).length;

    // Both sources failed or were rejected: nothing truthful to show.
    if (rowCount === 0 && errors.length >= 2) {
      return { plan: PLAN, message: `Could not read OpenDesign Go quota — ${errors.join("; ")}` };
    }

    if (rowCount === 0) {
      const tail = errors.length ? ` (${errors.join("; ")})` : "";
      return { plan: PLAN, message: `OpenDesign Go is connected but this account reports no quota${tail}.`, quotas: {} };
    }

    return { plan: PLAN, quotas };
  } catch (error: unknown) {
    return { plan: PLAN, message: `OpenDesign error: ${error instanceof Error ? error.message : String(error)}` };
  }
}
