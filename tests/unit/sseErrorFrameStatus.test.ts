/**
 * An upstream that reports failure inside the SSE stream (`data: {"error":…}`)
 * must reach a non-streaming client with that status, not a generic 502 — and
 * the non-streaming handler used to answer HTTP 200 with the error object as a
 * "chat.completion", after counting the request a success (decolua/9router
 * v0.5.112).
 */
import { describe, expect, it, vi } from "vitest";
import { handleForcedSSEToJson } from "@/server/llm-gateway/engine/handlers/chatCore/sseToJsonHandler";
import { handleNonStreamingResponse } from "@/server/llm-gateway/engine/handlers/chatCore/nonStreamingHandler";

type Outcome = { success: boolean; status?: number; error?: string };

const sse = (payload: unknown) => new Response(`data: ${JSON.stringify(payload)}\n\n`, { headers: { "content-type": "text/event-stream" } });

function ctx(providerResponse: Response) {
  return {
    providerResponse,
    sourceFormat: "openai",
    targetFormat: "openai",
    provider: "openai-compatible",
    model: "m",
    body: {},
    stream: false,
    translatedBody: {},
    finalBody: {},
    requestStartTime: Date.now(),
    connectionId: "c",
    apiKey: null,
    clientRawRequest: null,
    onRequestSuccess: vi.fn(),
    reqLogger: { logProviderResponse: vi.fn(), logConvertedResponse: vi.fn() },
    customToolNames: undefined,
    trackDone: vi.fn(),
    appendLog: vi.fn(),
    reqTag: "t",
    log: undefined,
  };
}

describe("SSE error frame on a non-streaming request", () => {
  it("forced SSE→JSON answers the upstream status", async () => {
    const context = ctx(sse({ error: { status: 429, message: "quota exceeded" } }));
    const result = await handleForcedSSEToJson(context as never) as Outcome | null;
    expect(result?.success).toBe(false);
    expect(result?.status).toBe(429);
    expect(String(result?.error)).toContain("quota exceeded");
  });

  it("forced SSE→JSON keeps 502 when the frame carries no usable status", async () => {
    const result = await handleForcedSSEToJson(ctx(sse({ error: { status: 200, message: "boom" } })) as never) as Outcome | null;
    expect(result?.status).toBe(502);
  });

  it("the non-streaming handler fails instead of answering 200 and counting a success", async () => {
    const context = ctx(sse({ error: { status: 503, message: "overloaded" } }));
    const result = await handleNonStreamingResponse(context as never) as Outcome;
    expect(result.success).toBe(false);
    expect(result.status).toBe(503);
    expect(context.onRequestSuccess).not.toHaveBeenCalled();
  });
});
