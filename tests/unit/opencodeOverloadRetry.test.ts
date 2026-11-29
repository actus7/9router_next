/**
 * OpenCode Free sheds load with 429 "The inference service is overloaded" even
 * after the request passes the gates; the official CLI retries it, and bursts
 * last ~20s. Any other 429/403 can mean the session id is spent or flagged:
 * keeping it made every later request fail the same way until a restart
 * (decolua/9router 989b1ee, #5559).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BaseExecutor } from "@/server/llm-gateway/engine/executors/base";
import { OpenCodeExecutor, stableOpencodeSessionId } from "@/server/llm-gateway/engine/executors/opencode";

const overloaded = () => new Response(JSON.stringify({ error: { message: "The inference service is overloaded. Please try again later." } }), { status: 429 });
const ok = () => new Response("data: [DONE]\n\n", { status: 200 });
const creds = { connectionId: "conn-overload" } as never;

function result(response: Response, session: string) {
  return { response, url: "https://opencode.ai/inference/v1/chat/completions", headers: { "x-opencode-session": session } } as never;
}

describe("OpenCode free lane rejections", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("retries an overload 429 with backoff and returns the first success", async () => {
    const session = stableOpencodeSessionId(creds);
    const spy = vi.spyOn(BaseExecutor.prototype, "execute")
      .mockResolvedValueOnce(result(overloaded(), session))
      .mockResolvedValueOnce(result(overloaded(), session))
      .mockResolvedValueOnce(result(ok(), session));
    const pending = new OpenCodeExecutor().execute({ model: "big-pickle", body: {}, stream: true, credentials: creds } as never);
    await vi.runAllTimersAsync();
    const out = await pending as { response: Response };
    expect(out.response.status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it("drops our session after a non-overload 429 so the next request mints a new one", async () => {
    const session = stableOpencodeSessionId(creds);
    vi.spyOn(BaseExecutor.prototype, "execute").mockResolvedValueOnce(
      result(new Response(JSON.stringify({ type: "error", error: { type: "FreeUsageLimitError" } }), { status: 429 }), session),
    );
    const out = await new OpenCodeExecutor().execute({ model: "big-pickle", body: {}, stream: true, credentials: creds } as never) as { response: Response };
    expect(out.response.status).toBe(429);
    expect(await out.response.text()).toContain("FreeUsageLimitError");
    expect(stableOpencodeSessionId(creds)).not.toBe(session);
  });

  it("stops retrying once the caller is gone: no retry before, an abort during the backoff", async () => {
    const session = stableOpencodeSessionId(creds);
    let spy = vi.spyOn(BaseExecutor.prototype, "execute").mockResolvedValue(result(overloaded(), session));
    const gone = new AbortController();
    gone.abort();
    const early = await new OpenCodeExecutor().execute({ model: "big-pickle", body: {}, stream: true, credentials: creds, signal: gone.signal } as never) as { response: Response };
    expect(early.response.status).toBe(429);
    expect(spy).toHaveBeenCalledTimes(1);

    spy.mockRestore();
    spy = vi.spyOn(BaseExecutor.prototype, "execute").mockResolvedValue(result(overloaded(), session));
    const ctrl = new AbortController();
    const pending = new OpenCodeExecutor().execute({ model: "big-pickle", body: {}, stream: true, credentials: creds, signal: ctrl.signal } as never);
    const settled = expect(pending).rejects.toThrow(/abort/i);
    await vi.advanceTimersByTimeAsync(100); // first 429 in, sleeping in the backoff
    ctrl.abort();
    await vi.runAllTimersAsync();
    await settled;
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
