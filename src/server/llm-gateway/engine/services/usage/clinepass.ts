/**
 * ClinePass usage — GET /api/v1/users/me/plan/usage-limits
 *
 * Auth:
 * - API key: Authorization: Bearer <apiKey>
 * - OAuth: buildClineHeaders(accessToken) → Bearer workos:<JWT>
 *
 * Response shape (verified against app.cline.bot dashboard):
 *   { success: true, data: { limits: [{ type, percentUsed, resetsAt }] } }
 *   type ∈ five_hour | weekly | monthly
 */

import { buildClineHeaders } from "../../shared/clineAuth";
import { fetchWithTimeout, parseResetTime, toFiniteNumber } from "./shared";

const USAGE_URL = "https://api.cline.bot/api/v1/users/me/plan/usage-limits";
const PLAN = "ClinePass";
const TIMEOUT_MS = 10000;
const ERROR_TEXT_MAX_CHARS = 120;

const WINDOW_LABELS: Readonly<Record<string, string>> = {
  five_hour: "Session (5h)",
  weekly: "Weekly (7d)",
  monthly: "Monthly",
};

const WINDOW_ORDER: readonly string[] = ["five_hour", "weekly", "monthly"];

interface LimitItem {
  type?: unknown;
  percentUsed?: unknown;
  resetsAt?: unknown;
}

interface PercentRow {
  used: number;
  total: number;
  remainingPercentage: number;
  resetAt: string | null;
}

function percentQuota(percentUsed: unknown, resetsAt: unknown): PercentRow {
  const used = Math.max(0, Math.min(100, toFiniteNumber(percentUsed, 0)));
  return {
    used,
    total: 100,
    remainingPercentage: Math.max(0, 100 - used),
    resetAt: parseResetTime(resetsAt),
  };
}

// An API key wins over an OAuth token; both use the same endpoint.
function buildAuthHeaders(accessToken: string, apiKey: string): Record<string, string> | null {
  const key = apiKey.trim();
  if (key) return { Accept: "application/json", Authorization: `Bearer ${key}` };
  const token = accessToken.trim();
  if (token) return buildClineHeaders(token, { Accept: "application/json" });
  return null;
}

function indexLimitsByType(limits: unknown[]): Map<string, LimitItem> {
  const byType = new Map<string, LimitItem>();
  for (const item of limits) {
    if (!item || typeof item !== "object") continue;
    const type = (item as LimitItem).type;
    if (typeof type === "string" && WINDOW_LABELS[type]) byType.set(type, item as LimitItem);
  }
  return byType;
}

export async function getClinepassUsage(
  accessToken: string | null | undefined = null,
  apiKey: string | null | undefined = null,
  proxyOptions: unknown = null,
): Promise<Record<string, unknown>> {
  const headers = buildAuthHeaders(accessToken ?? "", apiKey ?? "");
  if (!headers) {
    return { message: "ClinePass access token or API key not available." };
  }

  try {
    const response = await fetchWithTimeout(USAGE_URL, { method: "GET", headers }, TIMEOUT_MS, proxyOptions);

    if (response.status === 401 || response.status === 403) {
      return { plan: PLAN, message: "ClinePass authentication expired. Please re-authorize." };
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      return {
        plan: PLAN,
        message: `ClinePass usage API error (${response.status})${errText ? `: ${errText.slice(0, ERROR_TEXT_MAX_CHARS)}` : ""}`,
      };
    }

    const body: unknown = await response.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return { message: "ClinePass usage response was not JSON." };
    }

    const data = (body as { data?: { limits?: unknown } }).data;
    const limits = Array.isArray(data?.limits) ? data.limits : [];
    const byType = indexLimitsByType(limits);

    const quotas: Record<string, PercentRow> = {};
    for (const type of WINDOW_ORDER) {
      const item = byType.get(type);
      if (item) quotas[WINDOW_LABELS[type]] = percentQuota(item.percentUsed, item.resetsAt);
    }

    if (Object.keys(quotas).length === 0) {
      return { plan: PLAN, message: "ClinePass connected. No usage limits reported for this plan.", quotas: {} };
    }

    return { plan: PLAN, quotas };
  } catch (error: unknown) {
    return { message: `ClinePass usage error: ${error instanceof Error ? error.message : String(error)}` };
  }
}
