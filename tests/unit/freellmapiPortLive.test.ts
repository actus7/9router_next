import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { ADAPTERS } from "@/server/decisions/systemOne/adapters";
import type { DecisionRequest } from "@/server/decisions/systemOne/types";
import { buildSearchRequest } from "@/server/llm-gateway/engine/handlers/search/callers";
import { normalizeSearchResponse } from "@/server/llm-gateway/engine/handlers/search/normalizers";
import { AI_PROVIDERS } from "@/shared/constants/providers";

// Live check of what the freellmapi port reaches with no account at all:
// the keyless System One backends and the keyless search providers. Skipped by
// default — it spends the services' per-IP allowances. Fixed, harmless text only.
//
//   LIVE_FREELLMAPI=1 npx vitest run tests/unit/freellmapiPortLive.test.ts
const live = process.env.LIVE_FREELLMAPI === "1" ? describe : describe.skip;

const REVIEW: DecisionRequest = {
  state: "Ordered Tuesday, arrived Thursday. Packaging was clean and nothing was missing.",
  questions: {
    tone: { type: "choice", instructions: "Is this review positive or negative?", criteria: { positive: null, negative: null } },
    arrived: { type: "noul", instructions: "Did the order arrive?" },
    speed: { type: "score", instructions: "How fast was the delivery?", criteria: ["very slow", "slow", "ok", "fast"] },
  },
};

live("freellmapi port, live and keyless", () => {
  it.each([["halx", "THX-01"], ["aisense", "clef"]])("%s answers all three question types", async (backend, model) => {
    const result = await ADAPTERS[backend](null, model, REVIEW);
    expect(result.answers.tone).toMatchObject({ type: "choice", choice: "positive" });
    expect(result.answers.arrived.type).toBe("noul");
    expect(result.answers.speed.type).toBe("score");
  }, 30_000);

  it("Tanod answers one choice question with its free header", async () => {
    const result = await ADAPTERS.tanod(null, "nli-deberta-v3-xsmall", { state: REVIEW.state, questions: { tone: REVIEW.questions.tone } });
    expect(result.answers.tone).toMatchObject({ type: "choice" });
  }, 30_000);

  it.each(["parallel", "keenable"])("%s searches with no key", async (id) => {
    const config = { id, ...(AI_PROVIDERS[id].searchConfig as Record<string, unknown>) } as { id: string; baseUrl: string };
    const { url, init } = buildSearchRequest(config, { query: "Node.js release schedule", searchType: "web", maxResults: 3 });
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(25_000) });
    expect(response.status).toBe(200);
    const { results } = normalizeSearchResponse(id, (await response.json()) as Record<string, unknown>, "q", "web");
    expect(results.length).toBeGreaterThan(0);
    expect(String(results[0].url)).toMatch(/^https?:\/\//);
  }, 30_000);
});
