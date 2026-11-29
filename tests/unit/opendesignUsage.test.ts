import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/llm-gateway/engine/utils/proxyFetch", () => ({
  proxyAwareFetch: vi.fn(),
}));

import { proxyAwareFetch } from "@/server/llm-gateway/engine/utils/proxyFetch";
import { getUsageForProvider } from "@/server/llm-gateway/engine/services/usage";
import { USAGE_APIKEY_PROVIDERS } from "@/shared/constants/providers";

// Loosely typed view of a JSON-shaped result: tests read nested fields.
type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const API = "https://amr-api.open-design.ai/api/v1";
const WS = "c9cvnjeqq8watiii2r7p3k6g";
const CONTROL_KEY = "vela_ctrl_secret";
const RUNTIME_KEY = "sk-amr-runtime";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const PREFLIGHT = {
  schemaVersion: 1,
  workspaceId: WS,
  balanceUsd: "1.1000",
  codingPlan: {
    eligible: true,
    tier: "go",
    windows: [
      { durationSeconds: 18000, usedCredits: "32210", limitCredits: "50000", remainingCredits: "17790", resetsAt: "2026-11-29T18:00:00.000Z" },
      { durationSeconds: 604800, usedCredits: "74282", limitCredits: "150000", remainingCredits: "75718", resetsAt: "2026-12-05T00:00:00.000Z" },
    ],
  },
  funding: "coding_plan",
};

const WALLET = { balanceUsd: "1.1000", expiresAt: "2026-12-31T00:00:00.000Z", workspaceId: WS };

/** An Error override stands for a network failure: the fetch rejects instead of answering. */
function answer(override: Response | Error | undefined, fallback: Response): Response {
  if (override instanceof Error) throw override;
  return override ?? fallback;
}

/** Routes the three control-plane reads; each test overrides what it needs. */
function route(overrides: Partial<Record<"workspaces" | "preflight" | "wallet", Response | Error>> = {}) {
  vi.mocked(proxyAwareFetch).mockImplementation(async (url: unknown) => {
    const u = String(url);
    if (u === `${API}/workspaces`) return answer(overrides.workspaces, json({ items: [{ workspaceId: WS }] }));
    if (u === `${API}/workspaces/${WS}/billing/preflight`) return answer(overrides.preflight, json(PREFLIGHT));
    if (u === `${API}/workspaces/${WS}/wallet/balance`) return answer(overrides.wallet, json(WALLET));
    throw new Error(`unexpected url ${u}`);
  });
}

const connection = (psd: Record<string, unknown> = { opendesignControlKey: CONTROL_KEY }) => ({
  provider: "opendesign-go",
  apiKey: RUNTIME_KEY,
  providerSpecificData: psd,
});

describe("opendesign-go usage flags", () => {
  it("opts into the apikey quota dashboard", () => {
    expect(USAGE_APIKEY_PROVIDERS).toContain("opendesign-go");
  });
});

describe("getUsageForProvider(opendesign-go)", () => {
  beforeEach(() => {
    vi.mocked(proxyAwareFetch).mockReset();
  });

  it("renders the 5h window, the 7d window and the wallet balance", async () => {
    route();

    const out = (await getUsageForProvider(connection())) as Loose;

    expect(out.plan).toBe("OpenDesign Go");
    expect(Object.keys(out.quotas)).toEqual(["Session (5h)", "Weekly (7d)", "Balance ($)"]);
    expect(out.quotas["Session (5h)"]).toMatchObject({
      used: 32210, total: 50000, remainingPercentage: 35.58, resetAt: "2026-11-29T18:00:00.000Z",
    });
    expect(out.quotas["Balance ($)"]).toMatchObject({ used: 0, total: 1.1, remainingPercentage: 100, unit: "USD" });
  });

  it("sends the control key and the workspace header, never the runtime key", async () => {
    route();

    await getUsageForProvider(connection());

    for (const [, opts] of vi.mocked(proxyAwareFetch).mock.calls) {
      const headers = (opts as RequestInit).headers as Record<string, string>;
      expect(headers.Authorization).toBe(`Bearer ${CONTROL_KEY}`);
      expect(JSON.stringify(headers)).not.toContain(RUNTIME_KEY);
    }
    const preflightCall = vi.mocked(proxyAwareFetch).mock.calls.find(([u]) => String(u).endsWith("/billing/preflight"));
    expect(((preflightCall?.[1] as RequestInit).headers as Record<string, string>)["x-vela-workspace-id"]).toBe(WS);
  });

  it("keeps big credit strings exact instead of float-rounding them", async () => {
    const huge = "9007199254740993"; // 2^53 + 1 — not representable as a double
    route({
      preflight: json({
        workspaceId: WS,
        codingPlan: {
          eligible: true,
          windows: [{ durationSeconds: 604800, usedCredits: "1", limitCredits: huge, resetsAt: null }],
        },
      }),
    });

    const out = (await getUsageForProvider(connection())) as Loose;

    expect(out.quotas["Weekly (7d)"].remainingPercentage).toBe(100);
    expect(out.quotas["Weekly (7d)"].total).toBe(Number(huge));
  });

  it("asks for the Control Key when it is missing and never touches the network", async () => {
    const out = (await getUsageForProvider(connection({}))) as Loose;

    expect(out.message).toMatch(/control key not configured/i);
    expect(proxyAwareFetch).not.toHaveBeenCalled();
  });

  it("keeps the 5h/7d rows when the wallet read fails", async () => {
    route({ wallet: json({}, 500) });

    const out = (await getUsageForProvider(connection())) as Loose;

    expect(Object.keys(out.quotas)).toEqual(["Session (5h)", "Weekly (7d)"]);
  });

  it("keeps the balance row when preflight fails", async () => {
    route({ preflight: json({}, 500) });

    const out = (await getUsageForProvider(connection())) as Loose;

    expect(Object.keys(out.quotas)).toEqual(["Balance ($)"]);
  });

  it("returns a message only when both reads fail", async () => {
    route({ preflight: json({}, 500), wallet: json({}, 500) });

    const out = (await getUsageForProvider(connection())) as Loose;

    expect(out.quotas).toBeUndefined();
    expect(out.message).toMatch(/Could not read OpenDesign Go quota/);
  });

  it("rejects an answer carrying another workspaceId", async () => {
    route({ wallet: json({ ...WALLET, workspaceId: "someone-else" }) });

    const out = (await getUsageForProvider(connection())) as Loose;

    expect(out.quotas["Balance ($)"]).toBeUndefined();
    expect(out.quotas["Session (5h)"]).toBeDefined();
  });

  it("shows only the balance when the coding plan is ineligible", async () => {
    route({ preflight: json({ ...PREFLIGHT, codingPlan: { eligible: false, windows: [] } }) });

    const out = (await getUsageForProvider(connection())) as Loose;

    expect(Object.keys(out.quotas)).toEqual(["Balance ($)"]);
  });

  it("refuses to guess when the key sees several workspaces", async () => {
    route({ workspaces: json({ items: [{ workspaceId: WS }, { workspaceId: "team-ws" }] }) });

    const out = (await getUsageForProvider(connection())) as Loose;

    expect(out.quotas).toBeUndefined();
    expect(out.message).toMatch(/sees 2 workspaces/);
    expect(out.message).toContain("opendesignWorkspaceId");
  });

  it("uses the pinned workspace id without asking the list", async () => {
    route();

    const out = (await getUsageForProvider(connection({ opendesignControlKey: CONTROL_KEY, opendesignWorkspaceId: WS }))) as Loose;

    expect(out.quotas["Session (5h)"]).toBeDefined();
    const urls = vi.mocked(proxyAwareFetch).mock.calls.map(([u]) => String(u));
    expect(urls).not.toContain(`${API}/workspaces`);
  });

  it("returns a message (no throw) when the workspace list itself fails", async () => {
    route({ workspaces: json({}, 401) });

    const out = (await getUsageForProvider(connection())) as Loose;

    expect(out.message).toMatch(/Unable to resolve the OpenDesign workspace/);
  });
});
