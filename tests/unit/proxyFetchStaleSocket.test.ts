/**
 * Upstream edges (Cloudflare, NVIDIA NIM behind AWS Global Accelerator) drop
 * idle keep-alive sockets without a RST; the next request on that socket dies
 * with UND_ERR_SOCKET / "other side closed" before any header. undici evicts
 * the dead socket, so the direct leg replays such a failure once — never a
 * streamed body, never an aborted request, never a real connect error
 * (decolua/9router v0.5.116).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const socketError = () => Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_SOCKET", message: "other side closed" } });

// The direct leg stays on the global fetch (captured when the module loads).
async function load(fetchMock: ReturnType<typeof vi.fn>) {
  vi.resetModules();
  vi.stubGlobal("fetch", fetchMock);
  return import("@/server/llm-gateway/engine/utils/proxyFetch");
}

describe("direct leg: stale keep-alive socket", () => {
  beforeEach(() => vi.unstubAllEnvs());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("replays once and returns the second answer", async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(socketError())
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));
    const { proxyAwareFetch } = await load(fetchMock);
    const res = await proxyAwareFetch("https://api.example.test/v1/chat", { method: "POST", body: "{}" });
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not replay a streamed body, an aborted request or a connect failure", async () => {
    const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("{}")); c.close(); } });
    let fetchMock = vi.fn().mockRejectedValue(socketError());
    let mod = await load(fetchMock);
    await expect(mod.proxyAwareFetch("https://api.example.test/x", { method: "POST", body: stream, duplex: "half" } as RequestInit)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock = vi.fn().mockRejectedValue(socketError());
    mod = await load(fetchMock);
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(mod.proxyAwareFetch("https://api.example.test/x", { body: "{}", signal: ctrl.signal })).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock = vi.fn().mockRejectedValue(Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }));
    mod = await load(fetchMock);
    await expect(mod.proxyAwareFetch("https://api.example.test/x", { body: "{}" })).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("FETCH_FRESH_RETRY=off disables the replay", async () => {
    vi.stubEnv("FETCH_FRESH_RETRY", "off");
    const fetchMock = vi.fn().mockRejectedValue(socketError());
    const { proxyAwareFetch } = await load(fetchMock);
    await expect(proxyAwareFetch("https://api.example.test/x", { body: "{}" })).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
