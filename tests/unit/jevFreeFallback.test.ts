import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getProviderConnections = vi.hoisted(() => vi.fn());
const getTypesafeKey = vi.hoisted(() => vi.fn());
const getSettings = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db/repos/connectionsRepo", () => ({ getProviderConnections }));
vi.mock("@/lib/db/repos/settingsRepo", () => ({ getSettings }));
vi.mock("@/lib/db/repos/decisionKeysRepo", () => ({ getTypesafeKey }));

import { evaluateJev, probeJev, resetJevSettingsCache, type JevQuestion } from "@/server/decisions/jev";

const OPENCODE = "https://opencode.ai/zen/v1/systemone";
const HALX = "https://api.hal-x.ai/v1/systemone";
const AISENSE = "https://aisenseapi.com/services/v1/decide";
const QUESTIONS: Record<"code" | "tier", JevQuestion> = {
  code: { type: "boolean", instructions: "Is this about code?" },
  tier: { type: "score", instructions: "How hard?", criteria: ["easy", "medium", "hard"] },
};

type Call = [string, RequestInit];
const bodyOf = (call: unknown) => JSON.parse(String((call as Call)[1].body));

// The keyless System One services (HAL-X, AI SENSE) answer when the account
// has no Jev key, or when Jev fails — but only if the account opted in, since
// the state they judge is often the user's prompt.
describe("keyless System One fallback", () => {
  beforeEach(() => {
    delete process.env.AI_GATEWAY_API_KEY;
    resetJevSettingsCache();
    getTypesafeKey.mockResolvedValue(null);
    getProviderConnections.mockResolvedValue([]);
    getSettings.mockResolvedValue({ systemOneFreeFallback: true });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sends nothing anywhere when the account did not opt in", async () => {
    getSettings.mockResolvedValue({ systemOneFreeFallback: false });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await evaluateJev("fix my bug", QUESTIONS, 1000)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // The real Jev, keyless through OpenCode (live 2026-11-28: 200, billing_source free).
  it("asks OpenCode's free Jev first: Bearer public, client headers, `noul`, model jev-1.13-free", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      answers: { code: { type: "noul", noul: 0.99 }, tier: { type: "score", score: 2, probabilities: { 0: 0, 1: 0, 2: 1 } } },
    })));
    vi.stubGlobal("fetch", fetchMock);
    const answers = await evaluateJev("fix my bug", QUESTIONS, 1000);
    expect(answers?.code).toEqual({ type: "boolean", probability: 0.99 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as Call;
    expect(url).toBe(OPENCODE);
    expect(init.headers).toMatchObject({ authorization: "Bearer public", "x-opencode-client": "desktop", "User-Agent": "opencode/1.18.31" });
    const body = bodyOf(fetchMock.mock.calls[0]);
    expect(body.model).toBe("jev-1.13-free");
    expect(body.questions.code).toEqual({ type: "noul", instructions: "Is this about code?" });
  });

  it("asks HAL-X with no key, in its dialect: `question`, `noul`, model THX-01", async () => {
    const fetchMock = vi.fn(async (url: string) => url === OPENCODE ? new Response("busy", { status: 429 }) : new Response(JSON.stringify({
      answers: {
        code: { type: "noul", noul: 0.97 },
        tier: { type: "score", score: 1.2, probabilities: { 0: 0.2, 1: 0.5, 2: 0.3 }, confidence: 0.4 },
      },
    })));
    vi.stubGlobal("fetch", fetchMock);
    const answers = await evaluateJev("fix my bug", QUESTIONS, 1000);
    expect(answers?.code).toEqual({ type: "boolean", probability: 0.97 });
    expect(answers?.tier).toMatchObject({ type: "score", score: 1.2, confidence: 0.4 });
    const [url, init] = fetchMock.mock.calls[1] as unknown as Call;
    expect(url).toBe(HALX);
    expect((init.headers as Record<string, string>).authorization).toBeUndefined();
    const body = bodyOf(fetchMock.mock.calls[1]);
    expect(body.model).toBe("THX-01");
    expect(body.questions.code).toEqual({ type: "noul", question: "Is this about code?" });
  });

  it("falls through to AI SENSE when HAL-X fails, with object state and true/false criteria", async () => {
    const fetchMock = vi.fn(async (url: string) => url === HALX || url === OPENCODE
      ? new Response("down", { status: 503 })
      : new Response(JSON.stringify({
        answers: {
          code: { type: "noul", noul: 0.9 },
          tier: { type: "score", score: 1.9, probabilities: [0.01, 0.09, 0.9], confidence: 0.8 },
        },
      })));
    vi.stubGlobal("fetch", fetchMock);
    const answers = await evaluateJev("fix my bug", QUESTIONS, 1000);
    expect((fetchMock.mock.calls[2] as unknown as Call)[0]).toBe(AISENSE);
    const body = bodyOf(fetchMock.mock.calls[2]);
    expect(body).toMatchObject({ model: "clef", state: { message: "fix my bug" } });
    expect(body.questions.code.criteria).toEqual({ true: "yes", false: "no" });
    expect(answers?.tier).toMatchObject({ type: "score", probabilities: { 0: 0.01, 1: 0.09, 2: 0.9 } });
  });

  it("tries the account's keyed Jev first and only then the keyless services", async () => {
    getTypesafeKey.mockResolvedValue("ts_key");
    const fetchMock = vi.fn(async (url: string) => url === OPENCODE
      ? new Response(JSON.stringify({ answers: { code: { noul: 0.6 }, tier: { score: 1 } } }))
      : new Response("no credit", { status: 402 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await evaluateJev("x", QUESTIONS, 1000)).not.toBeNull();
    expect(fetchMock.mock.calls.map((c) => (c as unknown as Call)[0])).toEqual(["https://api.typesafe.ai/v1/systemone", OPENCODE]);
  });

  it("never answers a model the caller picked by name with a keyless one", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await evaluateJev("x", QUESTIONS, 1000, "typesafe-ai/jev-1.13")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("probeJev on the keyless fallback", () => {
  beforeEach(() => {
    delete process.env.AI_GATEWAY_API_KEY;
    resetJevSettingsCache();
    getTypesafeKey.mockResolvedValue(null);
    getProviderConnections.mockResolvedValue([]);
    getSettings.mockResolvedValue({ systemOneFreeFallback: true });
  });
  afterEach(() => vi.unstubAllGlobals());

  // OpenCode's "key" is the literal `public`: redacting it would mangle messages.
  it("does not redact the word `public` from an OpenCode error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "public free tier is busy" } }), { status: 503 })));
    const result = await probeJev(1000);
    expect(result).toMatchObject({ ok: false, reason: "http", message: "public free tier is busy" });
  });
});
