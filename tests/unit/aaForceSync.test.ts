import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The daily TTL protects the Artificial Analysis quota for the automatic path.
 * A manual sync is the operator asking for a fresh snapshot now, so it skips
 * the TTL — but unlike the automatic path it reports a failure instead of
 * quietly serving the stale snapshot.
 */
vi.mock("server-only", () => ({}));
const saveAaSnapshot = vi.hoisted(() => vi.fn(async () => {}));
const getAaSnapshotMeta = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db/repos/aaSnapshotRepo", () => ({
  getAaModels: vi.fn(async () => ({})),
  getAaSnapshotMeta,
  saveAaSnapshot,
}));

import { forceSyncAaSnapshot } from "@/server/application/use-cases/smart-routing/artificialAnalysis";

const page = (names: string[], hasMore = false) =>
  new Response(JSON.stringify({
    data: names.map((name) => ({ id: name, slug: name, name })),
    pagination: { has_more: hasMore },
  }), { status: 200 });

beforeEach(() => {
  vi.stubEnv("ARTIFICIAL_ANALYSIS_API_KEY", "key");
  // A snapshot fetched a minute ago: fresh for the automatic path.
  getAaSnapshotMeta.mockResolvedValue({ fetchedAt: new Date().toISOString(), indexVersion: 1, tier: "free", modelCount: 1 });
  saveAaSnapshot.mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("forceSyncAaSnapshot", () => {
  it("fetches even though the stored snapshot is fresh, and saves it", async () => {
    const fetchMock = vi.fn().mockResolvedValue(page(["Model A", "Model B"]));
    vi.stubGlobal("fetch", fetchMock);

    const snapshot = await forceSyncAaSnapshot();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(snapshot.meta.modelCount).toBe(2);
    expect(saveAaSnapshot).toHaveBeenCalledTimes(1);
  });

  // Since 2026-12-10 the API answers `performance` with every metric null and
  // serves speed and latency only in `performance_v3` (mean, not median).
  it("reads speed and latency from performance_v3 now that performance is all null", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      data: [{
        id: "glm", slug: "glm-5-3", name: "GLM-5.3 (Max)",
        performance: {
          median_output_tokens_per_second: null,
          median_time_to_first_token_seconds: null,
          median_time_to_first_answer_token_seconds: null,
          median_end_to_end_response_time_seconds: null,
        },
        performance_v3: {
          mean_output_tokens_per_second: 62,
          mean_time_to_first_token_seconds: 3.45,
          mean_time_to_first_answer_token_seconds: 79.11,
        },
      }],
      pagination: { has_more: false },
    }), { status: 200 })));

    const snapshot = await forceSyncAaSnapshot();
    const glm = snapshot.byNormName.glm53max;

    expect(glm.outputTokensPerSecond).toBe(62);
    expect(glm.ttftSeconds).toBe(3.45);
  });

  it("leaves speed and latency null when performance_v3 has no measurements", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      data: [{ id: "x", slug: "x", name: "Model X", performance: { median_output_tokens_per_second: null }, performance_v3: null }],
      pagination: { has_more: false },
    }), { status: 200 })));

    const snapshot = await forceSyncAaSnapshot();

    expect(snapshot.byNormName.modelx.outputTokensPerSecond).toBeNull();
    expect(snapshot.byNormName.modelx.ttftSeconds).toBeNull();
  });

  it("throws when Artificial Analysis refuses, leaving the stored snapshot alone", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 429 })));

    await expect(forceSyncAaSnapshot()).rejects.toThrow(/429/);
    expect(saveAaSnapshot).not.toHaveBeenCalled();
  });

  it("says so when the API key is not configured", async () => {
    vi.stubEnv("ARTIFICIAL_ANALYSIS_API_KEY", "");

    await expect(forceSyncAaSnapshot()).rejects.toThrow(/ARTIFICIAL_ANALYSIS_API_KEY/);
  });
});
