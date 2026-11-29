import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Paid-tier accounts get a per-model quota row for each model in the importantModels list.
 * The Gemini 4 tiers (Hydrogen, Carbon, Argon, Neon) are on the list, so their quota shows.
 */
vi.mock("@/server/llm-gateway/engine/services/usage/shared", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchWithTimeout: vi.fn(async (url: string) => {
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (url.includes("loadCodeAssist")) {
      return json({ cloudaicompanionProject: "p-1", currentTier: { name: "Plan" }, paidTier: { id: "g1-pro-tier" } });
    }
    if (url.includes("fetchAvailableModels")) {
      return json({
        models: {
          "gemini-4-hydrogen-high": { displayName: "Gemini 4 Hydrogen (High)", quotaInfo: { remainingFraction: 0.5, resetTime: "2026-12-01T00:00:00Z" } },
          "gemini-4-argon-low": { displayName: "Gemini 4 Argon (Low)", quotaInfo: { remainingFraction: 0.25, resetTime: "2026-12-01T00:00:00Z" } },
        },
      });
    }
    return json({ groups: [] });
  }),
}));

import { getAntigravityUsage } from "@/server/llm-gateway/engine/services/usage/google";
import { _clearWeeklyCache } from "@/server/llm-gateway/engine/services/usage/antigravity-weekly";

beforeEach(() => _clearWeeklyCache());

describe("getAntigravityUsage Gemini 4 quota rows", () => {
  it("shows the per-model quota of the Gemini 4 tiers on a paid account", async () => {
    const usage = await getAntigravityUsage("token", {}) as { quotas: Record<string, { remainingPercentage: number }> };

    expect(usage.quotas["gemini-4-hydrogen-high"]?.remainingPercentage).toBe(50);
    expect(usage.quotas["gemini-4-argon-low"]?.remainingPercentage).toBe(25);
  });
});
