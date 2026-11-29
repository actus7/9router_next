import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/llm-gateway/engine/utils/proxyFetch", () => ({
  proxyAwareFetch: vi.fn(),
}));

import { proxyAwareFetch } from "@/server/llm-gateway/engine/utils/proxyFetch";
import { getUsageForProvider } from "@/server/llm-gateway/engine/services/usage";
import { USAGE_APIKEY_PROVIDERS, USAGE_SUPPORTED_PROVIDERS } from "@/shared/constants/providers";

// Loosely typed view of a JSON-shaped result: tests read nested fields.
type Loose = string & { [key: string]: Loose } & Loose[];

/**
 * Synthetic quota reads GET /v2/quotas. Its public model catalog answers 200 to
 * any Bearer value, so the quota endpoint is also the only place a bad key is
 * reported. Shape from a live key (upstream 9router, 2026-11-11): two request
 * buckets with absolute counts and a weekly pool that only publishes a percent.
 */

const QUOTAS_URL = "https://api.synthetic.new/v2/quotas";

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const LIVE_BODY = {
  subscription: { limit: 500, requests: 120, renewsAt: "2026-12-01T00:00:00.000Z" },
  search: { hourly: { limit: 250, requests: 0, renewsAt: "2026-11-29T13:00:00.000Z" } },
  planWeeklyLimit: { nextRegenAt: "2026-12-06T00:00:00.000Z", percentRemaining: 84.23, nextRegenPercent: 2 },
};

describe("Synthetic registry flags", () => {
  it("lists synthetic for the quota dashboard, for OAuth and API-key connections", () => {
    expect(USAGE_SUPPORTED_PROVIDERS).toContain("synthetic");
    expect(USAGE_APIKEY_PROVIDERS).toContain("synthetic");
  });
});

describe("getUsageForProvider(synthetic)", () => {
  beforeEach(() => {
    vi.mocked(proxyAwareFetch).mockReset();
  });

  it("reads the quotas endpoint with the key as a Bearer token", async () => {
    vi.mocked(proxyAwareFetch).mockResolvedValue(jsonResponse(LIVE_BODY));

    await getUsageForProvider({ provider: "synthetic", apiKey: " syn_key " });

    const [url, opts] = vi.mocked(proxyAwareFetch).mock.calls[0];
    expect(url).toBe(QUOTAS_URL);
    expect((opts as RequestInit).headers).toMatchObject({ Authorization: "Bearer syn_key" });
  });

  it("maps the subscription and hourly search buckets to counted rows", async () => {
    vi.mocked(proxyAwareFetch).mockResolvedValue(jsonResponse(LIVE_BODY));

    const out = (await getUsageForProvider({ provider: "synthetic", apiKey: "k" })) as Record<string, Loose>;

    expect(out.plan).toBe("Synthetic");
    expect(out.quotas.Subscription).toMatchObject({
      used: 120, total: 500, remainingPercentage: 76, resetAt: "2026-12-01T00:00:00.000Z",
    });
    expect(out.quotas["Search (hourly)"]).toMatchObject({ used: 0, total: 250, remainingPercentage: 100 });
  });

  it("maps the weekly pool to a 0-100 bar from percentRemaining", async () => {
    vi.mocked(proxyAwareFetch).mockResolvedValue(jsonResponse(LIVE_BODY));

    const out = (await getUsageForProvider({ provider: "synthetic", apiKey: "k" })) as Record<string, Loose>;

    expect(out.quotas.Weekly).toMatchObject({
      total: 100, remainingPercentage: 84.23, resetAt: "2026-12-06T00:00:00.000Z",
    });
  });

  it("skips the weekly row when the plan carries no weekly window", async () => {
    vi.mocked(proxyAwareFetch).mockResolvedValue(jsonResponse({ subscription: LIVE_BODY.subscription }));

    const out = (await getUsageForProvider({ provider: "synthetic", apiKey: "k" })) as Record<string, Loose>;

    expect(out.quotas.Weekly).toBeUndefined();
    expect(out.quotas.Subscription).toBeDefined();
  });

  it("reports a rejected key as an authentication failure, not as zero quota", async () => {
    vi.mocked(proxyAwareFetch).mockResolvedValue(jsonResponse({}, 401));

    const out = (await getUsageForProvider({ provider: "synthetic", apiKey: "bad" })) as Record<string, Loose>;

    expect(out.plan).toBe("Synthetic");
    expect(out.message).toMatch(/authentication failed/i);
    expect(out.quotas).toBeUndefined();
  });

  it("reports other HTTP errors with their status", async () => {
    vi.mocked(proxyAwareFetch).mockResolvedValue(jsonResponse({}, 500));

    const out = (await getUsageForProvider({ provider: "synthetic", apiKey: "k" })) as Record<string, Loose>;

    expect(out.message).toMatch(/\(500\)/);
  });

  it("reports no quota rows when the limits are missing or zero", async () => {
    const bodies = [{ subscription: {} }, { subscription: { limit: 0, requests: 0 } }, { unexpected: true }];
    for (const body of bodies) {
      vi.mocked(proxyAwareFetch).mockResolvedValue(jsonResponse(body));

      const out = (await getUsageForProvider({ provider: "synthetic", apiKey: "k" })) as Record<string, Loose>;

      expect(out.quotas).toEqual({});
      expect(out.message).toMatch(/no quota data/i);
    }
  });

  it("returns a plan-tagged message when the fetch throws", async () => {
    vi.mocked(proxyAwareFetch).mockRejectedValue(new Error("socket hang up"));

    const out = (await getUsageForProvider({ provider: "synthetic", apiKey: "k" })) as Record<string, Loose>;

    expect(out.message).toBe("Synthetic error: socket hang up");
  });

  it("asks for a key instead of calling upstream when none is stored", async () => {
    const out = (await getUsageForProvider({ provider: "synthetic", apiKey: "   " })) as Record<string, Loose>;

    expect(out.message).toMatch(/api key not available/i);
    expect(proxyAwareFetch).not.toHaveBeenCalled();
  });
});
