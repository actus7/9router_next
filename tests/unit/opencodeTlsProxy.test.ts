/**
 * OpenCode Free gates on the TLS ClientHello, so its requests go through the
 * impersonating wreq transport. With a Proxy Pool / connection proxy set, the
 * request used to take undici's ProxyAgent instead — Node's TLS, refused as a
 * 429 — so the free tier never worked behind a proxy. The proxy now rides the
 * wreq transport, one per proxy (decolua/9router a76c2af).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

describe("proxy on a TLS-gated provider", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.doUnmock("wreq-js");
    vi.resetModules();
  });

  it("proxyAwareFetch hands the proxy to a proxy-capable directFetch instead of undici", async () => {
    vi.resetModules();
    // 203.0.113.0/24 is a documentation range; the SSRF guard needs to be told.
    vi.stubEnv("ALLOW_PRIVATE_PROVIDER_ENDPOINTS", "true");
    const { proxyAwareFetch } = await import("@/server/llm-gateway/engine/utils/proxyFetch");
    const directFetch = Object.assign(vi.fn(async () => new Response("ok")), { proxyCapable: true });
    const res = await proxyAwareFetch("https://opencode.ai/inference/v1/chat/completions", { method: "POST", body: "{}", directFetch }, {
      connectionProxyEnabled: true,
      connectionProxyUrl: "http://user:pass@203.0.113.7:3128",
    } as never);
    expect(res.status).toBe(200);
    expect(directFetch).toHaveBeenCalledTimes(1);
    expect((directFetch.mock.calls[0] as unknown[])[2]).toBe("http://user:pass@203.0.113.7:3128");
  });

  // Keyed by the full proxy URL: rotating-proxy services tell sessions apart by
  // the user, so two accounts on one host:port must not share a transport.
  it("the TLS client keeps one wreq transport per proxy URL, credentials included", async () => {
    vi.resetModules();
    const createTransport = vi.fn(async (opts: Record<string, unknown>) => ({ opts }));
    const fetch = vi.fn(async () => ({ status: 200, statusText: "OK", headers: new Headers(), body: null }));
    vi.doMock("wreq-js", () => ({ createTransport, fetch }));
    const { opencodeTlsFetch } = await import("@/server/llm-gateway/engine/services/opencodeTlsClient");
    await opencodeTlsFetch("https://opencode.ai/x", {});
    await opencodeTlsFetch("https://opencode.ai/x", {}, "http://a:1@203.0.113.7:3128");
    await opencodeTlsFetch("https://opencode.ai/x", {}, "http://b:2@203.0.113.7:3128");
    await opencodeTlsFetch("https://opencode.ai/x", {}, "socks5://203.0.113.8:1080");
    await opencodeTlsFetch("https://opencode.ai/x", {}, "http://a:1@203.0.113.7:3128");
    expect(createTransport).toHaveBeenCalledTimes(4);
    const proxies = createTransport.mock.calls.map((c) => (c[0] as { proxy?: string }).proxy);
    expect(proxies).toEqual([undefined, "http://a:1@203.0.113.7:3128", "http://b:2@203.0.113.7:3128", "socks5://203.0.113.8:1080"]);
  });
});
