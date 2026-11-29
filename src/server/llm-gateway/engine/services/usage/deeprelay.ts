/**
 * DeepRelay usage — prepaid balance, hourly burn rate and best-effort spend history.
 *
 *   GET https://api.deeprelay.ai/v1/billing/balance  → primary source
 *   GET https://api.deeprelay.ai/v1/usage?bucket=day → optional spend history
 *   Auth: Bearer <apiKey>
 *
 * DeepRelay bills per token with no cap, so there is no quota to drain: the rows
 * are informational (remaining wallet, burn rate when reported, spend history once
 * the vendor populates it). The spend read never delays or fails the balance row.
 */

import { fetchWithTimeout, parseResetTime, toFiniteNumber } from "./shared";
import { proxyAwareFetch } from "../../utils/proxyFetch";

const BALANCE_URL = "https://api.deeprelay.ai/v1/billing/balance";
const USAGE_URL = "https://api.deeprelay.ai/v1/usage?bucket=day";
const PLAN = "DeepRelay";
const BALANCE_TIMEOUT_MS = 10000;
const USAGE_TIMEOUT_MS = 5000;
const CENTS_PER_DOLLAR = 100;
const ERROR_TEXT_MAX_CHARS = 120;

type JsonObject = Record<string, unknown>;

interface SpendRow {
  used: number;
  total: number;
  remainingPercentage: number;
  resetAt: string | null;
  unlimited: true;
  unit: "USD";
  windowStart: string | null;
}

function centsToUsd(cents: unknown): number {
  return Math.round(toFiniteNumber(cents, 0)) / CENTS_PER_DOLLAR;
}

function authHeaders(apiKey: string): Record<string, string> {
  return { Authorization: `Bearer ${apiKey.trim()}`, Accept: "application/json" };
}

// The vendor's error slug, so the UI can say why a 403 happened.
function readErrorCode(body: JsonObject | null): string | null {
  const error = body?.error as JsonObject | undefined;
  const code = error?.code ?? error?.type ?? body?.code;
  return typeof code === "string" ? code : null;
}

/**
 * Sums `data[].cost_cents` into one spend row. Null for an empty history: "0.00 USD spent"
 * for an account with no records would mislead, so the row is omitted.
 */
function spendQuota(usageBody: JsonObject | null): SpendRow | null {
  const rows = Array.isArray(usageBody?.data) ? (usageBody?.data as unknown[]) : [];
  if (rows.length === 0) return null;

  let totalCents = 0;
  let earliest: string | null = null;
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const r = row as JsonObject;
    totalCents += toFiniteNumber(r.cost_cents, 0);
    const bucketStart = parseResetTime(r.bucket_start);
    if (bucketStart && (earliest === null || bucketStart < earliest)) earliest = bucketStart;
  }

  return {
    used: Math.round(totalCents) / CENTS_PER_DOLLAR,
    total: 0,
    // No cap on a per-token gateway: renders as "N used · Unlimited".
    remainingPercentage: 100,
    resetAt: null,
    unlimited: true,
    unit: "USD",
    windowStart: earliest,
  };
}

async function fetchUsageSpend(apiKey: string, proxyOptions: unknown): Promise<SpendRow | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), USAGE_TIMEOUT_MS);
  try {
    const response = (await proxyAwareFetch(
      USAGE_URL,
      { method: "GET", headers: authHeaders(apiKey), signal: controller.signal },
      proxyOptions as never,
    )) as Response;
    if (!response.ok) return null;
    return spendQuota((await response.json().catch(() => null)) as JsonObject | null);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function balanceFailure(response: Response, body: JsonObject | null, errText: string): JsonObject | null {
  if (response.status === 401) return { plan: PLAN, message: "DeepRelay authentication failed. Check the API key." };
  if (response.status === 403) {
    return {
      plan: PLAN,
      // Keys are scope-limited; without `billing:read` the wallet is invisible even though chat works.
      message: readErrorCode(body) === "insufficient_scope"
        ? "DeepRelay key is missing the billing:read scope needed to read the wallet."
        : "DeepRelay access forbidden for this API key.",
    };
  }
  if (!response.ok) {
    return {
      plan: PLAN,
      message: `DeepRelay balance API error (${response.status})${errText ? `: ${errText.slice(0, ERROR_TEXT_MAX_CHARS)}` : ""}`,
    };
  }
  return null;
}

export async function getDeepRelayUsage(apiKey: string | null | undefined, proxyOptions: unknown = null): Promise<JsonObject> {
  if (!apiKey || typeof apiKey !== "string" || !apiKey.trim()) {
    return { message: "DeepRelay API key not available. Add a key to view usage." };
  }

  try {
    const response = await fetchWithTimeout(BALANCE_URL, { method: "GET", headers: authHeaders(apiKey) }, BALANCE_TIMEOUT_MS, proxyOptions);

    if (!response.ok) {
      const body = response.status === 403 ? ((await response.json().catch(() => null)) as JsonObject | null) : null;
      const errText = response.status === 403 ? "" : await response.text().catch(() => "");
      const failure = balanceFailure(response, body, errText);
      if (failure) return failure;
    }

    const balance = (await response.json().catch(() => null)) as JsonObject | null;
    if (!balance || typeof balance !== "object") {
      return { plan: PLAN, message: "DeepRelay balance response was not JSON." };
    }

    const dollars = balance.balance_dollars !== undefined
      ? toFiniteNumber(balance.balance_dollars, 0)
      : centsToUsd(balance.balance_cents);

    // The wallet is money still available: `used` is 0 and the bar drains from 100% as credits are spent.
    const quotas: Record<string, unknown> = {
      "Balance ($)": {
        used: 0,
        total: Math.max(0, Math.round(dollars * CENTS_PER_DOLLAR) / CENTS_PER_DOLLAR),
        remainingPercentage: dollars > 0 ? 100 : 0,
        resetAt: null,
        unlimited: false,
        unit: "USD",
      },
    };

    // A burn rate of 0 would render as a permanent "0 used · Unlimited" row.
    const burnPerHour = centsToUsd(balance.burn_cents_per_hour);
    if (burnPerHour > 0) {
      quotas["Burn rate ($/h)"] = { used: burnPerHour, total: 0, remainingPercentage: 100, resetAt: null, unlimited: true, unit: "USD" };
    }

    const spend = await fetchUsageSpend(apiKey.trim(), proxyOptions);
    if (spend) quotas["Spend (30d)"] = spend;

    return { plan: PLAN, quotas };
  } catch (error: unknown) {
    return { message: `DeepRelay error: ${error instanceof Error ? error.message : String(error)}` };
  }
}
