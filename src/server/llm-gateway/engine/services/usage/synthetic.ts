/**
 * Synthetic usage — GET https://api.synthetic.new/v2/quotas
 * Auth: Bearer <apiKey>
 *
 * Live-verified 2026-11-11 with a real key:
 *   {
 *     "subscription": { "limit": 500, "requests": 0, "renewsAt": "..." },
 *     "search": { "hourly": { "limit": 250, "requests": 0, "renewsAt": "..." } },
 *     "planWeeklyLimit": { "nextRegenAt": "...", "percentRemaining": 84.23, "nextRegenPercent": 2 }
 *   }
 *
 * The request buckets are absolute counts (used = requests, total = limit).
 * `planWeeklyLimit` only publishes the percentage still available, so it is
 * shown as a 0-100 bar; the absolute credit count is not exposed by the API.
 */

import { fetchWithTimeout, parseResetTime, toFiniteNumber } from "./shared";

const QUOTAS_URL = "https://api.synthetic.new/v2/quotas";
const PLAN = "Synthetic";
const TIMEOUT_MS = 10000;
const ERROR_TEXT_MAX_CHARS = 120;

interface CountBucket {
  limit?: unknown;
  requests?: unknown;
  renewsAt?: unknown;
}

interface WeeklyPool {
  percentRemaining?: unknown;
  nextRegenAt?: unknown;
}

interface QuotaRow {
  used: number;
  total: number;
  remainingPercentage: number;
  resetAt: string | null;
  unlimited: false;
}

// Request bucket → display name. `search` nests the shared bucket shape under `hourly`.
const REQUEST_BUCKETS: ReadonlyArray<readonly [string, "subscription" | "search.hourly"]> = [
  ["Subscription", "subscription"],
  ["Search (hourly)", "search.hourly"],
];

function pickBucket(data: Record<string, unknown>, path: "subscription" | "search.hourly"): unknown {
  return path.split(".").reduce<unknown>((acc, key) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[key] : undefined), data);
}

// Absolute count bucket. null when the vendor omits it or reports a non-positive
// limit: a "0 / 0" row is noise, not a quota.
function countQuota(bucket: unknown): QuotaRow | null {
  if (!bucket || typeof bucket !== "object") return null;
  const { limit, requests, renewsAt } = bucket as CountBucket;
  const total = toFiniteNumber(limit, 0);
  if (total <= 0) return null;
  const used = Math.max(0, Math.min(total, toFiniteNumber(requests, 0)));
  return {
    used,
    total,
    // Pinned explicitly so the bar reads the same wherever the row is rendered.
    remainingPercentage: Math.round(((total - used) / total) * 100),
    resetAt: parseResetTime(renewsAt),
    unlimited: false,
  };
}

// Weekly pool exposes only `percentRemaining`. A missing value means the plan has
// no weekly window (e.g. pay-as-you-go keys): skip the row rather than invent 100%.
function weeklyQuota(weekly: unknown): QuotaRow | null {
  if (!weekly || typeof weekly !== "object") return null;
  const { percentRemaining, nextRegenAt } = weekly as WeeklyPool;
  if (percentRemaining === undefined || percentRemaining === null || percentRemaining === "") return null;
  const remainingPercentage = Math.max(0, Math.min(100, toFiniteNumber(percentRemaining, 0)));
  return {
    used: Math.round((100 - remainingPercentage) * 100) / 100,
    total: 100,
    remainingPercentage,
    resetAt: parseResetTime(nextRegenAt),
    unlimited: false,
  };
}

export async function getSyntheticUsage(apiKey: string | null | undefined, proxyOptions: unknown = null): Promise<Record<string, unknown>> {
  if (!apiKey || typeof apiKey !== "string" || !apiKey.trim()) {
    return { message: "Synthetic API key not available. Add a key to view usage." };
  }

  try {
    const response = await fetchWithTimeout(
      QUOTAS_URL,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey.trim()}`,
          Accept: "application/json",
        },
      },
      TIMEOUT_MS,
      proxyOptions,
    );

    if (response.status === 401 || response.status === 403) {
      return { plan: PLAN, message: "Synthetic authentication failed. Check the API key." };
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      return {
        plan: PLAN,
        message: `Synthetic quotas API error (${response.status})${errText ? `: ${errText.slice(0, ERROR_TEXT_MAX_CHARS)}` : ""}`,
      };
    }

    const data: unknown = await response.json().catch(() => null);
    if (!data || typeof data !== "object") {
      return { plan: PLAN, message: "Synthetic quotas response was not JSON." };
    }
    const body = data as Record<string, unknown>;

    const quotas: Record<string, QuotaRow> = {};
    for (const [name, path] of REQUEST_BUCKETS) {
      const quota = countQuota(pickBucket(body, path));
      if (quota) quotas[name] = quota;
    }
    const weekly = weeklyQuota(body.planWeeklyLimit);
    if (weekly) quotas.Weekly = weekly;

    if (Object.keys(quotas).length === 0) {
      return { plan: PLAN, message: "Synthetic connected. No quota data reported for this key.", quotas: {} };
    }

    return { plan: PLAN, quotas };
  } catch (error: unknown) {
    return { plan: PLAN, message: `Synthetic error: ${error instanceof Error ? error.message : String(error)}` };
  }
}
