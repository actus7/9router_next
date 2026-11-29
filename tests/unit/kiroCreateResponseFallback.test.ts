import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const proxyFetchMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/llm-gateway/engine/utils/proxyFetch", () => ({
  proxyAwareFetch: proxyFetchMock,
}));

import { KiroExecutor } from "@/server/llm-gateway/engine/executors/kiro";

const CR_PATH = "/v1/responses";
const RATE_LIMITED_BODY = JSON.stringify({ reason: "USER_REQUEST_RATE_EXCEEDED", message: "slow down" });

const BODY = {
  conversationState: {
    conversationId: "conv-1",
    history: [],
    currentMessage: {
      userInputMessage: { content: "ola", modelId: "claude-sonnet-4.5", origin: "AI_EDITOR" },
    },
  },
};

function credentialsFor(region?: string) {
  return {
    accessToken: "token",
    providerSpecificData: { authMethod: "builder-id", ...(region ? { region } : {}) },
  };
}

function crStream(text: string): string {
  const events = [
    { type: "response.output_text.delta", delta: text },
    { type: "response.completed", response: { status: "completed", usage: { input_tokens: 3, output_tokens: 2 } } },
  ];
  return events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
}

function sseResponse(text: string): Response {
  return new Response(text, { status: 200, headers: { "content-type": "text/event-stream" } });
}

function urlsCalled(): string[] {
  return proxyFetchMock.mock.calls.map((call) => String(call[0]));
}

function crCalls(): string[] {
  return urlsCalled().filter((url) => url.endsWith(CR_PATH));
}

async function readAll(response: Response): Promise<string> {
  return response.text();
}

describe("KiroExecutor CreateResponse fallback", () => {
  const originalMode = process.env.NINEROUTER_KIRO_CREATE_RESPONSE;
  const originalAlias = process.env.KIRO_CREATE_RESPONSE;

  beforeEach(() => {
    proxyFetchMock.mockReset();
    delete process.env.NINEROUTER_KIRO_CREATE_RESPONSE;
    delete process.env.KIRO_CREATE_RESPONSE;
  });

  afterEach(() => {
    if (originalMode === undefined) delete process.env.NINEROUTER_KIRO_CREATE_RESPONSE;
    else process.env.NINEROUTER_KIRO_CREATE_RESPONSE = originalMode;
    if (originalAlias === undefined) delete process.env.KIRO_CREATE_RESPONSE;
    else process.env.KIRO_CREATE_RESPONSE = originalAlias;
  });

  function routeFetch(handler: (url: string) => Response) {
    proxyFetchMock.mockImplementation(async (url: string) => handler(String(url)));
  }

  function run(credentials = credentialsFor()) {
    return new KiroExecutor().execute({
      model: "claude-sonnet-4.5",
      body: BODY,
      stream: true,
      credentials,
      log: undefined,
    } as never);
  }

  it("replays a USER_REQUEST_RATE_EXCEEDED 429 on runtime /v1/responses and streams OpenAI chunks", async () => {
    routeFetch((url) =>
      url.endsWith(CR_PATH)
        ? sseResponse(crStream("oi"))
        : new Response(RATE_LIMITED_BODY, { status: 429 })
    );

    const result = await run();

    expect(result?.response?.status).toBe(200);
    expect(crCalls()).toEqual(["https://runtime.us-east-1.kiro.dev/v1/responses"]);
    const text = await readAll(result!.response);
    const chunks = text
      .split("\n")
      .filter((line) => line.startsWith("data: ") && line !== "data: [DONE]")
      .map((line) => JSON.parse(line.slice(6)));
    expect(chunks.some((c) => c.choices[0].delta.content === "oi")).toBe(true);
  });

  it("does not call CreateResponse when the mode is off", async () => {
    process.env.NINEROUTER_KIRO_CREATE_RESPONSE = "off";
    routeFetch(() => new Response(RATE_LIMITED_BODY, { status: 429 }));

    const result = await run();

    expect(result?.response?.status).toBe(429);
    expect(crCalls()).toEqual([]);
  });

  it("uses the legacy KIRO_CREATE_RESPONSE alias when the primary variable is unset", async () => {
    process.env.KIRO_CREATE_RESPONSE = "off";
    routeFetch(() => new Response(RATE_LIMITED_BODY, { status: 429 }));

    await run();

    expect(crCalls()).toEqual([]);
  });

  it("goes straight to CreateResponse in always mode", async () => {
    process.env.NINEROUTER_KIRO_CREATE_RESPONSE = "always";
    routeFetch((url) => (url.endsWith(CR_PATH) ? sseResponse(crStream("direto")) : new Response("nope", { status: 500 })));

    const result = await run();

    expect(result?.response?.status).toBe(200);
    expect(urlsCalled().some((url) => url.includes("generateAssistantResponse"))).toBe(false);
  });

  it("sends the bearer to us-east-1 when the region is outside the runtime allowlist", async () => {
    routeFetch((url) =>
      url.endsWith(CR_PATH) ? sseResponse(crStream("x")) : new Response(RATE_LIMITED_BODY, { status: 429 })
    );

    await run(credentialsFor("ap-south-1"));

    expect(crCalls()).toEqual(["https://runtime.us-east-1.kiro.dev/v1/responses"]);
  });

  it("uses an allowlisted region in the runtime hostname", async () => {
    routeFetch((url) =>
      url.endsWith(CR_PATH) ? sseResponse(crStream("x")) : new Response(RATE_LIMITED_BODY, { status: 429 })
    );

    await run(credentialsFor("eu-central-1"));

    expect(crCalls()).toEqual(["https://runtime.eu-central-1.kiro.dev/v1/responses"]);
  });

  it("does not fall back on a 429 that lacks USER_REQUEST_RATE_EXCEEDED", async () => {
    routeFetch(() => new Response("Too many requests", { status: 429 }));

    const result = await run();

    expect(result?.response?.status).toBe(429);
    expect(crCalls()).toEqual([]);
  });

  it("retries CreateResponse once after 1500ms when it itself returns 429", async () => {
    let crAttempts = 0;
    routeFetch((url) => {
      if (!url.endsWith(CR_PATH)) return new Response(RATE_LIMITED_BODY, { status: 429 });
      crAttempts++;
      return crAttempts === 1 ? new Response("busy", { status: 429 }) : sseResponse(crStream("depois"));
    });

    const started = Date.now();
    const result = await run();

    expect(result?.response?.status).toBe(200);
    expect(crCalls()).toHaveLength(2);
    expect(Date.now() - started).toBeGreaterThanOrEqual(1400);
  });
});
