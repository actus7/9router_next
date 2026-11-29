import { beforeEach, describe, expect, it, vi } from "vitest";

import { AntigravityExecutor } from "@/server/llm-gateway/engine/executors/antigravity";
import { proxyAwareFetch } from "@/server/llm-gateway/engine/utils/proxyFetch";
import { readBodyOnce } from "@/server/llm-gateway/engine/utils/antigravityPromptRejection";

vi.mock("@/server/llm-gateway/engine/utils/proxyFetch", () => ({
  proxyAwareFetch: vi.fn(),
}));

/**
 * Antigravity answers a refused system prompt with a bare 429 RESOURCE_EXHAUSTED
 * (no details). That is request-scoped, not quota: it must surface as a 400, never
 * be retried, and the prompt is retried once with the system text in the first user turn.
 */
const credentials = { projectId: "p-1", email: "a@b.c", connectionId: "c-1", accessToken: "t" };
const BARE_429 = JSON.stringify({
  error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Resource has been exhausted (e.g. check quota)." },
});
const QUOTA_429 = JSON.stringify({
  error: {
    code: 429,
    status: "RESOURCE_EXHAUSTED",
    message: "Individual quota reached. Resets in 1h56m",
    details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "1s" }],
  },
});

function systemTextAfter(text: string): string {
  const body = {
    model: "gemini-3-pro-high",
    request: {
      systemInstruction: { parts: [{ text }] },
      contents: [{ role: "user", parts: [{ text: "oi" }] }],
    },
  };
  const out = new AntigravityExecutor().transformRequest("gemini-3-pro-high", body, false, credentials as never) as Record<string, unknown>;
  const request = out.request as { systemInstruction: { parts: Array<{ text: string }> } };
  return request.systemInstruction.parts.map((p) => p.text).join("");
}

function upstreamResponse(status: number, text: string): Response {
  return new Response(text, { status, headers: { "content-type": "application/json" } });
}

describe("antigravity bare 429 is a request-scoped 400", () => {
  it("parseError maps a bare RESOURCE_EXHAUSTED to 400 with an explanation", () => {
    const parsed = new AntigravityExecutor().parseError(upstreamResponse(429, BARE_429), BARE_429);

    expect(parsed.status).toBe(400);
    expect(parsed.message).toMatch(/not your quota/);
  });

  it("parseError keeps a real quota 429 as 429", () => {
    const parsed = new AntigravityExecutor().parseError(upstreamResponse(429, QUOTA_429), QUOTA_429);

    expect(parsed.status).toBe(429);
  });

  it("computeRetryDelay vetoes retry of a refused prompt", async () => {
    const delay = await new AntigravityExecutor().computeRetryDelay(upstreamResponse(429, BARE_429), 1, 1000);

    expect(delay).toBe(false);
  });
});

describe("antigravity fingerprinted prompts", () => {
  it.each([
    "You are Hermes Agent, an AI assistant.\n# Google model operational directives\nBe brief.",
    "You are Hermes Agent, an AI assistant.\nFor help with Hermes Agent itself, see the docs.\nBe brief.",
  ])("drops the Hermes operational lines: %s", (text) => {
    const out = systemTextAfter(text);

    expect(out).not.toMatch(/Google model operational directives|For help with Hermes Agent itself/);
    expect(out).toContain("Be brief.");
  });

  it("rewrites the OpenClaw header", () => {
    const out = systemTextAfter("You are a personal assistant running inside OpenClaw. Help.");

    expect(out).toContain("You are a personal assistant running inside Antigravity. Help.");
    expect(out).not.toContain("OpenClaw");
  });
});

describe("antigravity identity prompt", () => {
  it("leads the system instruction with the official identity", () => {
    expect(systemTextAfter("Help.")).toMatch(/^You are Antigravity Agent, /);
  });

  it("does not duplicate an identity the prompt already carries", () => {
    const text = "You are Antigravity Agent, already here. Help.";

    expect(systemTextAfter(text)).toBe(text);
  });
});

describe("readBodyOnce", () => {
  it("reads a body without clone() once and serves later text() callers from that read", async () => {
    let reads = 0;
    const plain = {
      status: 429,
      text: async () => {
        reads++;
        return BARE_429;
      },
    } as unknown as Response;

    expect(await readBodyOnce(plain)).toBe(BARE_429);
    expect(await plain.text()).toBe(BARE_429);
    expect(await readBodyOnce(plain)).toBe(BARE_429);
    expect(reads).toBe(1);
  });
});

describe("antigravity execute retries a refused prompt once", () => {
  beforeEach(() => {
    vi.mocked(proxyAwareFetch).mockReset();
  });

  it("resends with the system text moved into the first user turn", async () => {
    vi.mocked(proxyAwareFetch)
      .mockResolvedValueOnce(upstreamResponse(429, BARE_429))
      .mockResolvedValueOnce(upstreamResponse(200, "{}"));
    const body = {
      model: "gemini-3-pro-high",
      request: {
        systemInstruction: { parts: [{ text: "Be brief." }] },
        contents: [{ role: "user", parts: [{ text: "oi" }] }],
      },
    };

    const result = await new AntigravityExecutor().execute({
      model: "gemini-3-pro-high",
      body,
      stream: false,
      credentials: credentials as never,
    });

    expect(result.response.status).toBe(200);
    expect(vi.mocked(proxyAwareFetch)).toHaveBeenCalledTimes(2);
    const secondSent = JSON.parse(String(vi.mocked(proxyAwareFetch).mock.calls[1][1]?.body));
    expect(JSON.stringify(secondSent.request.contents[0])).toContain("Be brief.");
  });
});
