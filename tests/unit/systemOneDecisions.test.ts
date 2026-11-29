import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getProviderConnections = vi.hoisted(() => vi.fn());
const getSettings = vi.hoisted(() => vi.fn());
const evaluateJev = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/repos/connectionsRepo", () => ({ getProviderConnections }));
vi.mock("@/lib/db/repos/settingsRepo", () => ({ getSettings }));
vi.mock("@/lib/db/tenant", () => ({ currentTenantId: () => "tenant-1" }));
vi.mock("@/server/decisions/jev", () => ({ evaluateJev, JEV_MODEL: "typesafe-ai/jev" }));

import { ADAPTERS } from "@/server/decisions/systemOne/adapters";
import { listDecisionModels, resetDecisionCooldowns, runDecision } from "@/server/decisions/systemOne/router";
import { DecisionError, type DecisionRequest } from "@/server/decisions/systemOne/types";
import { handleDecisionPOST } from "@/server/application/use-cases/http/v1/decisions";

const REVIEW: DecisionRequest = {
  state: "Arrived on time, nothing missing.",
  questions: {
    tone: { type: "choice", instructions: "Positive or negative?", criteria: { positive: null, negative: null } },
    ok: { type: "noul", instructions: "Did it arrive?" },
  },
};
const GOOD = { answers: { tone: { type: "choice", choice: "positive", probabilities: { positive: 0.9, negative: 0.1 } }, ok: { type: "noul", noul: 0.95 } } };

type Call = [string, RequestInit];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const sent = (fetchMock: ReturnType<typeof vi.fn>, i = 0) => {
  const [url, init] = fetchMock.mock.calls[i] as unknown as Call;
  return { url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) };
};

beforeEach(() => {
  resetDecisionCooldowns();
  getSettings.mockResolvedValue({ systemOneFreeFallback: false });
  getProviderConnections.mockResolvedValue([]);
  evaluateJev.mockResolvedValue(null);
});
afterEach(() => vi.unstubAllGlobals());

describe("System One dialects", () => {
  it("HAL-X: `question` instead of `instructions`, no auth header", async () => {
    const fetchMock = vi.fn(async () => json(GOOD));
    vi.stubGlobal("fetch", fetchMock);
    await ADAPTERS.halx(null, "THX-01", REVIEW);
    const { url, headers, body } = sent(fetchMock);
    expect(url).toBe("https://api.hal-x.ai/v1/systemone");
    expect(headers.authorization).toBeUndefined();
    expect(body.questions.ok).toEqual({ type: "noul", question: "Did it arrive?" });
  });

  it("AI SENSE: object state, true/false criteria for yes/no, every choice described", async () => {
    const fetchMock = vi.fn(async () => json(GOOD));
    vi.stubGlobal("fetch", fetchMock);
    await ADAPTERS.aisense(null, "clef", REVIEW);
    const { body } = sent(fetchMock);
    expect(body.state).toEqual({ message: REVIEW.state });
    expect(body.questions.ok.criteria).toEqual({ true: "yes", false: "no" });
    expect(body.questions.tone.criteria).toEqual({ positive: "positive", negative: "negative" });
  });

  it("Cloudflare: account in the URL, short Clef selector in the body", async () => {
    const fetchMock = vi.fn(async () => json({ success: true, result: GOOD }));
    vi.stubGlobal("fetch", fetchMock);
    await ADAPTERS.cloudflare({ apiKey: "cf", accountId: "acc1" }, "@cf/cloudflare/clef-flash", REVIEW);
    const { url, body } = sent(fetchMock);
    expect(url).toBe("https://api.cloudflare.com/client/v4/accounts/acc1/ai/run/@cf/cloudflare/clef-flash");
    expect(body.model).toBe("clef-flash");
  });

  it("BlockRun: named questions in, named answers out", async () => {
    const fetchMock = vi.fn(async () => json({
      model: "gpt-6-luna",
      answers: [
        { name: "tone", type: "choice", choice: "positive", confidence: 0.8, probabilities: [{ value: "positive", probability: 0.8 }, { value: "negative", probability: 0.2 }] },
        { name: "ok", type: "predicate", probability: 0.9 },
      ],
    }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await ADAPTERS.blockrun({ apiKey: "br" }, "gpt-6-luna", REVIEW);
    expect(sent(fetchMock).body.questions[1]).toMatchObject({ name: "ok", type: "predicate" });
    expect(result.answers.ok).toEqual({ type: "noul", noul: 0.9 });
    expect(result.answers.tone).toMatchObject({ type: "choice", choice: "positive" });
  });

  it("rejects an answer outside the asked options instead of passing it on", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ answers: { tone: { choice: "neutral" }, ok: { noul: 0.5 } } })));
    await expect(ADAPTERS.halx(null, "THX-01", REVIEW)).rejects.toThrow(/invalid answer for "tone"/);
  });
});

describe("routing", () => {
  it("auto: Jev first, then a keyed backend; keyless ones stay out without the opt-in", async () => {
    getProviderConnections.mockImplementation(async ({ provider }: { provider: string }) =>
      provider === "gemini" ? [{ id: "g1", apiKey: "gk" }] : []);
    const fetchMock = vi.fn(async () => json(GOOD));
    vi.stubGlobal("fetch", fetchMock);
    const result = await runDecision(REVIEW);
    expect(evaluateJev).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ model: "google/gemini-decision-1", provider: "google" });
    expect(fetchMock.mock.calls.every((c) => !String((c as unknown as Call)[0]).includes("hal-x"))).toBe(true);
  });

  it("answers through Jev and maps its boolean back to noul", async () => {
    evaluateJev.mockResolvedValue({
      tone: { type: "choice", choice: "positive", confidence: 0.9, probabilities: { positive: 0.9 } },
      ok: { type: "boolean", probability: 0.8 },
    });
    const result = await runDecision(REVIEW, { model: "jev" });
    expect(result.answers.ok).toEqual({ type: "noul", noul: 0.8 });
    expect(evaluateJev.mock.calls[0][1].ok).toEqual({ type: "boolean", instructions: "Did it arrive?" });
  });

  it("a rate-limited key is benched and the next account answers", async () => {
    getProviderConnections.mockResolvedValue([{ id: "a", apiKey: "k1" }, { id: "b", apiKey: "k2" }]);
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) =>
      (init.headers as Record<string, string>)["x-goog-api-key"] === "k1" ? json({}, 429) : json(GOOD));
    vi.stubGlobal("fetch", fetchMock);
    await runDecision(REVIEW, { model: "google/gemini-decision-1" });
    await runDecision(REVIEW, { model: "google/gemini-decision-1" });
    // Second run skips the benched k1 entirely.
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("refuses a keyless model unless the account opted into the free fallback", async () => {
    await expect(runDecision(REVIEW, { model: "halx/THX-01" })).rejects.toMatchObject({ status: 403 });
    getSettings.mockResolvedValue({ systemOneFreeFallback: true });
    vi.stubGlobal("fetch", vi.fn(async () => json(GOOD)));
    await expect(runDecision(REVIEW, { model: "halx/THX-01" })).resolves.toMatchObject({ provider: "halx" });
  });

  it("never answers a named model with another one, and 404s an unknown one", async () => {
    await expect(runDecision(REVIEW, { model: "google/gemini-decision-1" })).rejects.toBeInstanceOf(DecisionError);
    await expect(runDecision(REVIEW, { model: "nope/x" })).rejects.toMatchObject({ status: 404 });
  });

  it("lists models with what this account can use", async () => {
    getProviderConnections.mockImplementation(async ({ provider }: { provider: string }) => (provider === "cloudflare-ai" ? [{ id: "c", apiKey: "k" }] : []));
    const list = await listDecisionModels();
    expect(list.find((m) => m.id === "@cf/cloudflare/clef")?.available).toBe(true);
    expect(list.find((m) => m.id === "halx/THX-01")?.available).toBe(false);
  });
});

describe("POST /v1/decisions", () => {
  const post = (body: unknown) => handleDecisionPOST(new Request("http://x/v1/decisions", { method: "POST", body: JSON.stringify(body) }));

  it("400s a malformed request before routing anything", async () => {
    expect((await post({ state: "x", questions: {} })).status).toBe(400);
    expect((await post({ state: "x", questions: { a: { type: "choice", instructions: "?" } } })).status).toBe(400);
    expect(evaluateJev).not.toHaveBeenCalled();
  });

  it("accepts the gateway's `boolean` spelling and 503s when nothing can answer", async () => {
    const res = await post({ state: "x", questions: { a: { type: "boolean", instructions: "?" } } });
    expect(res.status).toBe(503);
    expect(evaluateJev.mock.calls[0][1].a.type).toBe("boolean");
  });
});
