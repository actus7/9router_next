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
 * ClinePass quota reads GET /api/v1/users/me/plan/usage-limits. The three
 * windows (five_hour, weekly, monthly) come back as percentUsed, and both API
 * keys (plain Bearer) and WorkOS OAuth tokens (Bearer workos:<JWT>) use it.
 */

const USAGE_URL = "https://api.cline.bot/api/v1/users/me/plan/usage-limits";

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const LIVE_BODY = {
  success: true,
  data: {
    limits: [
      { type: "monthly", percentUsed: 12, resetsAt: "2026-12-01T00:00:00.000Z" },
      { type: "five_hour", percentUsed: 40, resetsAt: "2026-11-29T18:00:00.000Z" },
      { type: "weekly", percentUsed: 75.5, resetsAt: "2026-12-06T00:00:00.000Z" },
      { type: "unknown_window", percentUsed: 99 },
    ],
  },
};

describe("ClinePass registry flags", () => {
  it("lists clinepass for the quota dashboard, for OAuth and API-key connections", () => {
    expect(USAGE_SUPPORTED_PROVIDERS).toContain("clinepass");
    expect(USAGE_APIKEY_PROVIDERS).toContain("clinepass");
  });
});

describe("getUsageForProvider(clinepass)", () => {
  beforeEach(() => {
    vi.mocked(proxyAwareFetch).mockReset();
  });

  it("sends an API key as a plain Bearer token to the usage-limits endpoint", async () => {
    vi.mocked(proxyAwareFetch).mockResolvedValue(jsonResponse(LIVE_BODY));

    await getUsageForProvider({ provider: "clinepass", apiKey: " cline_key " });

    const [url, opts] = vi.mocked(proxyAwareFetch).mock.calls[0];
    expect(url).toBe(USAGE_URL);
    expect((opts as RequestInit).headers).toMatchObject({ Authorization: "Bearer cline_key" });
  });

  it("sends an OAuth access token with the workos: prefix", async () => {
    vi.mocked(proxyAwareFetch).mockResolvedValue(jsonResponse(LIVE_BODY));

    await getUsageForProvider({ provider: "clinepass", accessToken: "jwt-abc" });

    const [, opts] = vi.mocked(proxyAwareFetch).mock.calls[0];
    expect((opts as RequestInit).headers).toMatchObject({ Authorization: "Bearer workos:jwt-abc" });
  });

  it("maps the five_hour, weekly and monthly windows in dashboard order, ignoring unknown ones", async () => {
    vi.mocked(proxyAwareFetch).mockResolvedValue(jsonResponse(LIVE_BODY));

    const out = (await getUsageForProvider({ provider: "clinepass", apiKey: "k" })) as Record<string, Loose>;

    expect(out.plan).toBe("ClinePass");
    expect(Object.keys(out.quotas)).toEqual(["Session (5h)", "Weekly (7d)", "Monthly"]);
    expect(out.quotas["Session (5h)"]).toEqual({
      used: 40, total: 100, remainingPercentage: 60, resetAt: "2026-11-29T18:00:00.000Z",
    });
    expect(out.quotas["Weekly (7d)"]).toMatchObject({ used: 75.5, remainingPercentage: 24.5 });
  });

  it("clamps percentUsed to 0-100", async () => {
    vi.mocked(proxyAwareFetch).mockResolvedValue(
      jsonResponse({ data: { limits: [{ type: "monthly", percentUsed: 150 }] } }),
    );

    const out = (await getUsageForProvider({ provider: "clinepass", apiKey: "k" })) as Record<string, Loose>;

    expect(out.quotas.Monthly).toMatchObject({ used: 100, remainingPercentage: 0 });
  });

  it("reports a rejected key or token as expired, not as zero usage", async () => {
    vi.mocked(proxyAwareFetch).mockResolvedValue(jsonResponse({}, 401));

    const out = (await getUsageForProvider({ provider: "clinepass", apiKey: "bad" })) as Record<string, Loose>;

    expect(out.plan).toBe("ClinePass");
    expect(out.message).toMatch(/authentication expired/i);
    expect(out.quotas).toBeUndefined();
  });

  it("reports other HTTP errors with their status", async () => {
    vi.mocked(proxyAwareFetch).mockResolvedValue(jsonResponse({}, 503));

    const out = (await getUsageForProvider({ provider: "clinepass", apiKey: "k" })) as Record<string, Loose>;

    expect(out.message).toMatch(/\(503\)/);
  });

  it("reports no quota rows when the plan has no usage windows", async () => {
    vi.mocked(proxyAwareFetch).mockResolvedValue(jsonResponse({ data: { limits: [] } }));

    const out = (await getUsageForProvider({ provider: "clinepass", apiKey: "k" })) as Record<string, Loose>;

    expect(out.quotas).toEqual({});
    expect(out.message).toMatch(/no usage limits/i);
  });

  it("asks for a credential instead of calling upstream when none is stored", async () => {
    const out = (await getUsageForProvider({ provider: "clinepass" })) as Record<string, Loose>;

    expect(out.message).toMatch(/not available/i);
    expect(proxyAwareFetch).not.toHaveBeenCalled();
  });
});
