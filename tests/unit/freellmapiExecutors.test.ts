import { afterEach, describe, expect, it, vi } from "vitest";

const proxyAwareFetch = vi.hoisted(() => vi.fn());
vi.mock("@/server/llm-gateway/engine/utils/proxyFetch", () => ({ proxyAwareFetch }));

import { filterOpenAIText } from "@/server/llm-gateway/engine/utils/openaiTextFilter";
import { onomeoSignatureFilter } from "@/server/llm-gateway/engine/executors/onomeo";
import { novaiAnswerFilter } from "@/server/llm-gateway/engine/executors/novai";
import { JamaiExecutor, jamaiHeaders } from "@/server/llm-gateway/engine/executors/jamai";
import { MoondreamExecutor, moondreamUnsupported } from "@/server/llm-gateway/engine/executors/moondream";
import { SailExecutor, sailEventsFromResponse } from "@/server/llm-gateway/engine/executors/sail";
import { getExecutor } from "@/server/llm-gateway/engine/executors";
import type { Credentials } from "@/server/llm-gateway/engine/services/types";

const sse = (deltas: string[]) =>
  new Response(
    deltas.map((d) => `data: ${JSON.stringify({ id: "c", model: "m", choices: [{ index: 0, delta: { content: d }, finish_reason: null }] })}\n\n`).join("") + "data: [DONE]\n\n",
    { headers: { "content-type": "text/event-stream" } },
  );

async function streamedText(response: Response): Promise<string> {
  const text = await response.text();
  return text
    .split("\n")
    .filter((l) => l.startsWith("data: {"))
    .map((l) => JSON.parse(l.slice(6)).choices?.[0]?.delta?.content ?? "")
    .join("");
}

describe("openai text filter (onomeo, NovAI)", () => {
  it("drops onomeo's signature when it arrives as its own final delta", async () => {
    const out = filterOpenAIText(sse(["Hello", " world", "\n\n— via onomeo.com"]), onomeoSignatureFilter);
    expect(await streamedText(out)).toBe("Hello world");
  });

  it("drops the signature even when it is split across deltas, and keeps look-alike text", async () => {
    const split = filterOpenAIText(sse(["Hi\n\n— via ono", "meo.com"]), onomeoSignatureFilter);
    expect(await streamedText(split)).toBe("Hi");
    const lookalike = filterOpenAIText(sse(["a — via ", "onomeo docs"]), onomeoSignatureFilter);
    expect(await streamedText(lookalike)).toBe("a — via onomeo docs");
  });

  it("strips the signature from a non-streamed answer", async () => {
    const json = new Response(JSON.stringify({ choices: [{ message: { content: "Answer\n\n— via onomeo.com" } }] }), {
      headers: { "content-type": "application/json" },
    });
    expect((await filterOpenAIText(json, onomeoSignatureFilter).json()).choices[0].message.content).toBe("Answer");
  });

  it("unwraps NovAI's nested answer envelope across chunks but leaves interior literals", async () => {
    const out = filterOpenAIText(sse(["<answer><|begin_of_", "box|>42 is <answer>", " literal<|end_of_box|></ans", "wer>"]), novaiAnswerFilter);
    expect(await streamedText(out)).toBe("42 is <answer> literal");
  });

  it("passes error responses through untouched", async () => {
    const err = new Response("nope", { status: 429 });
    expect(filterOpenAIText(err, onomeoSignatureFilter)).toBe(err);
  });
});

describe("JamAI", () => {
  it("splits proj_…:jamai_pat_… into the bearer PAT and X-PROJECT-ID, and rejects anything else", () => {
    expect(jamaiHeaders("proj_abc:jamai_pat_xyz")).toEqual({ Authorization: "Bearer jamai_pat_xyz", "X-PROJECT-ID": "proj_abc" });
    expect(jamaiHeaders("jamai_pat_xyz")).toBeNull();
    const headers = new JamaiExecutor().buildHeaders({ apiKey: "proj_abc:jamai_pat_xyz" } as Credentials, false);
    expect(headers.Authorization).toBe("Bearer jamai_pat_xyz");
  });

  it("never passes an upstream error body on (it can echo the request headers)", () => {
    const parsed = new JamaiExecutor().parseError(new Response(null, { status: 400 }), '{"request_headers":{"authorization":"Bearer jamai_pat_secret"}}');
    expect(parsed.message).not.toContain("secret");
  });
});

describe("Moondream", () => {
  it("refuses remote image URLs and tools, accepts base64 images", () => {
    const remote = { messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "https://x.example/a.png" } }] }] };
    expect(moondreamUnsupported(remote)).toMatch(/base64/);
    expect(moondreamUnsupported({ messages: [], tools: [{ type: "function" }] })).toMatch(/tool/);
    const inline = { messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] }] };
    expect(moondreamUnsupported(inline)).toBeNull();
  });

  it("answers an unsupported request with 422 without calling upstream, and maps max_tokens", async () => {
    const executor = new MoondreamExecutor();
    const result = await executor.execute({ model: "moondream3", body: { messages: [], tools: [{}] }, stream: false, credentials: { apiKey: "k" } as Credentials });
    expect(result.response.status).toBe(422);
    expect(proxyAwareFetch).not.toHaveBeenCalled();
    const body = executor.transformRequest("moondream3", { messages: [], max_tokens: 64, stop: ["x"] }, false, {} as Credentials);
    expect(body).toMatchObject({ max_completion_tokens: 64 });
    expect(body).not.toHaveProperty("max_tokens");
    expect(body).not.toHaveProperty("stop");
  });
  afterEach(() => vi.unstubAllGlobals());
});

describe("Sail", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("synthesizes the Responses events the translator reads from a finished response", () => {
    const events = sailEventsFromResponse({
      id: "r1",
      status: "completed",
      output: [
        { type: "message", content: [{ type: "output_text", text: "Hi" }] },
        { type: "function_call", call_id: "c1", name: "lookup", arguments: '{"q":1}' },
      ],
    });
    const types = events.split("\n").filter((l) => l.startsWith("event: ")).map((l) => l.slice(7));
    expect(types).toEqual([
      "response.created",
      "response.output_text.delta",
      "response.output_item.added",
      "response.function_call_arguments.delta",
      "response.output_item.done",
      "response.completed",
    ]);
  });

  it("submits on the flex window in the background and polls until the response settles", async () => {
    const calls: Array<[string, RequestInit]> = [];
    proxyAwareFetch.mockImplementation(async (url: string, init: RequestInit) => {
      calls.push([url, init]);
      if (init.method === "POST") return new Response(JSON.stringify({ id: "r1", status: "queued" }), { headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ id: "r1", status: "completed", output: [] }), { headers: { "content-type": "application/json" } });
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const result = await new SailExecutor().execute({ model: "m", body: { input: [], stream: true }, stream: false, credentials: { apiKey: "k" } as Credentials });
      const payload = await result.response.json();
      expect(payload, JSON.stringify(payload)).toMatchObject({ status: "completed" });
    } finally {
      vi.useRealTimers();
    }
    const submitted = JSON.parse(String(calls[0][1].body));
    expect(submitted).toMatchObject({ background: true, metadata: { completion_window: "flex" } });
    expect(submitted).not.toHaveProperty("stream");
    expect(calls[1][0]).toBe("https://api.sailresearch.com/v1/responses/r1");
  });
});

describe("registration", () => {
  it("maps each ported provider to its own executor", () => {
    for (const [id, Executor] of [["jamai", JamaiExecutor], ["moondream", MoondreamExecutor], ["sail", SailExecutor]] as const) {
      expect(getExecutor(id)).toBeInstanceOf(Executor);
    }
  });
});
