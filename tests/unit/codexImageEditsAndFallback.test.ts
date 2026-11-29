import { afterEach, describe, expect, it, vi } from "vitest";

import { handleImageGenerationCore } from "@/server/llm-gateway/engine/handlers/imageGenerationCore";

const RESPONSES_URL = "https://chatgpt.com/backend-api/codex/responses";
const EDITS_URL = "https://chatgpt.com/backend-api/codex/images/edits";
const PNG_B64 = "aW1hZ2U=";

const CREDENTIALS = {
  accessToken: "token",
  providerSpecificData: { chatgptAccountId: "acc-1" },
};

const HOST_REJECTED = {
  detail: "The 'gpt-6-sol' model is not supported when using Codex with a ChatGPT account.",
  error: { type: "invalid_request_error", code: "model_not_found" },
};

function imageStream(): Response {
  const event = {
    type: "response.output_item.done",
    item: { type: "image_generation_call", result: PNG_B64 },
  };
  return new Response(`event: response.output_item.done\ndata: ${JSON.stringify(event)}\n\n`, {
    headers: { "content-type": "text/event-stream" },
  });
}

function json(payload: unknown, status = 200): Response {
  return Response.json(payload, { status });
}

function sentBodies(fetchMock: ReturnType<typeof vi.fn>): Array<Record<string, unknown>> {
  return fetchMock.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string));
}

function run(model: string, body: Record<string, unknown>) {
  return handleImageGenerationCore({
    body: { prompt: "cat", ...body },
    modelInfo: { provider: "codex", model },
    credentials: { ...CREDENTIALS },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("codex image edits use the native images/edits endpoint", () => {
  it("sends a reference-image edit to /images/edits with a native JSON body", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ created: 1, data: [{ b64_json: PNG_B64 }] }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await run("gpt-image-2", { images: [PNG_B64] });

    expect(result.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(EDITS_URL);
    const [sent] = sentBodies(fetchMock);
    expect(sent).toMatchObject({ model: "gpt-image-2", prompt: "cat", n: 1, size: "auto" });
    expect(sent.images).toEqual([{ image_url: `data:image/png;base64,${PNG_B64}` }]);
    expect(sent.input).toBeUndefined();
  });

  it("keeps Responses for an edit that asks for explicit output controls", async () => {
    const fetchMock = vi.fn().mockResolvedValue(imageStream());
    vi.stubGlobal("fetch", fetchMock);

    const result = await run("gpt-image-2", { images: [PNG_B64], size: "1024x1024" });

    expect(result.success).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe(RESPONSES_URL);
  });
});

describe("codex image falls back to gpt-5.6-terra when the account rejects gpt-6-sol", () => {
  it("retries once on gpt-5.6-terra and reports success", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(HOST_REJECTED, 400))
      .mockResolvedValueOnce(imageStream());
    vi.stubGlobal("fetch", fetchMock);

    const result = await run("gpt-image-2", { size: "1024x1024" });

    expect(result.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [first, second] = sentBodies(fetchMock);
    expect(first.model).toBe("gpt-6-sol");
    expect(second.model).toBe("gpt-5.6-terra");
    expect((second.tools as Array<Record<string, unknown>>)[0].model).toBe("gpt-image-2");
  });

  it("does not swap the host for a *-image model requested by name", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(HOST_REJECTED, 400));
    vi.stubGlobal("fetch", fetchMock);

    const result = await run("gpt-6-sol-image", { size: "1024x1024" });

    expect(result.success).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry other upstream 400s", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ detail: "Invalid size." }, 400));
    vi.stubGlobal("fetch", fetchMock);

    const result = await run("gpt-image-2", { size: "1024x1024" });

    expect(result.success).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
