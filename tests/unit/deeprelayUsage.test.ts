import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/llm-gateway/engine/utils/proxyFetch", () => ({
  proxyAwareFetch: vi.fn(),
}));

import { proxyAwareFetch } from "@/server/llm-gateway/engine/utils/proxyFetch";
import REGISTRY from "@/server/llm-gateway/engine/providers/registry/index";
import { getUsageForProvider } from "@/server/llm-gateway/engine/services/usage";
import { USAGE_APIKEY_PROVIDERS } from "@/shared/constants/providers";

// Loosely typed view of a JSON-shaped result: tests read nested fields.
type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const BALANCE_URL = "https://api.deeprelay.ai/v1/billing/balance";
const USAGE_URL = "https://api.deeprelay.ai/v1/usage?bucket=day";
const KEY = "deeprelay_test_key";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const BALANCE = { balance_cents: 445, balance_dollars: 4.45, burn_cents_per_hour: 0 };

/** An Error override stands for a network failure: the fetch rejects instead of answering. */
function answer(override: Response | Error | undefined, fallback: Response): Response {
  if (override instanceof Error) throw override;
  return override ?? fallback;
}

/** Routes the balance and spend reads; each test overrides what it needs. */
function route(overrides: Partial<Record<"balance" | "usage", Response | Error>> = {}) {
  vi.mocked(proxyAwareFetch).mockImplementation(async (url: unknown) => {
    const u = String(url);
    if (u === BALANCE_URL) return answer(overrides.balance, json(BALANCE));
    if (u === USAGE_URL) return answer(overrides.usage, json({ data: [], next_cursor: null }));
    throw new Error(`unexpected url ${u}`);
  });
}

describe("deeprelay registry entry", () => {
  const entry = REGISTRY.find((e) => e.id === "deeprelay") as Loose;

  it("is listed for the apikey quota dashboard", () => {
    expect(USAGE_APIKEY_PROVIDERS).toContain("deeprelay");
  });

  it("targets api.deeprelay.ai on the three verified lanes", () => {
    const formats = (entry.transports as Loose[]).map((t) => t.format).sort();
    expect(formats).toEqual(["claude", "openai", "openai-responses"]);
    for (const t of entry.transports as Loose[]) {
      expect(String(t.baseUrl)).toMatch(/^https:\/\/api\.deeprelay\.ai\/v1\//);
    }
  });

  it("ships no static catalogue and forwards any id it is given", () => {
    expect(entry.models).toBeUndefined();
    expect(entry.passthroughModels).toBe(true);
  });

  it("routes the dr and relay aliases", () => {
    expect(entry.aliases).toEqual(expect.arrayContaining(["dr", "relay"]));
    expect(entry.alias).toBe("deeprelay");
  });
});

describe("getUsageForProvider(deeprelay)", () => {
  beforeEach(() => {
    vi.mocked(proxyAwareFetch).mockReset();
  });

  it("renders the wallet balance as a USD row", async () => {
    route();

    const out = (await getUsageForProvider({ provider: "deeprelay", apiKey: KEY })) as Loose;

    expect(out.plan).toBe("DeepRelay");
    expect(out.quotas["Balance ($)"]).toEqual({
      used: 0, total: 4.45, remainingPercentage: 100, resetAt: null, unlimited: false, unit: "USD",
    });
    expect(out.quotas["Burn rate ($/h)"]).toBeUndefined();
  });

  it("shows the hourly burn rate only when the account reports one", async () => {
    route({ balance: json({ ...BALANCE, burn_cents_per_hour: 12 }) });

    const out = (await getUsageForProvider({ provider: "deeprelay", apiKey: KEY })) as Loose;

    expect(out.quotas["Burn rate ($/h)"]).toMatchObject({ used: 0.12, unlimited: true, unit: "USD" });
  });

  it("sums the spend history into a best-effort row", async () => {
    route({
      usage: json({
        data: [
          { cost_cents: 150, bucket_start: "2026-11-10T00:00:00Z" },
          { cost_cents: 50, bucket_start: "2026-11-11T00:00:00Z" },
        ],
      }),
    });

    const out = (await getUsageForProvider({ provider: "deeprelay", apiKey: KEY })) as Loose;

    expect(out.quotas["Spend (30d)"]).toMatchObject({ used: 2, unlimited: true, unit: "USD" });
  });

  it("keeps the balance row when the spend history fails", async () => {
    route({ usage: new Error("network down") });

    const out = (await getUsageForProvider({ provider: "deeprelay", apiKey: KEY })) as Loose;

    expect(out.quotas["Balance ($)"]).toBeDefined();
    expect(out.quotas["Spend (30d)"]).toBeUndefined();
  });

  it("reports a rejected key as an authentication failure", async () => {
    route({ balance: json({}, 401) });

    const out = (await getUsageForProvider({ provider: "deeprelay", apiKey: KEY })) as Loose;

    expect(out.message).toMatch(/authentication failed/i);
    expect(out.quotas).toBeUndefined();
  });

  it("explains a missing billing:read scope instead of a generic 403", async () => {
    route({ balance: json({ error: { code: "insufficient_scope" } }, 403) });

    const out = (await getUsageForProvider({ provider: "deeprelay", apiKey: KEY })) as Loose;

    expect(out.message).toMatch(/billing:read/);
  });

  it("asks for a key and never touches the network when none is stored", async () => {
    const out = (await getUsageForProvider({ provider: "deeprelay", apiKey: "" })) as Loose;

    expect(out.message).toMatch(/API key not available/);
    expect(proxyAwareFetch).not.toHaveBeenCalled();
  });
});
