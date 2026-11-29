/**
 * Node 22's built-in fetch bundles undici 6; the `undici` package here is v8.
 * Handing a v8 dispatcher (Agent, ProxyAgent) to the built-in fetch fails every
 * request with "invalid onRequestStart method" — which is what the connection
 * proxy path did. Nothing is mocked: a real local server answers.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { proxyAwareFetch } from "@/server/llm-gateway/engine/utils/proxyFetch";

let server: http.Server;
let base = "";
let proxy: http.Server;
let proxyUrl = "";
let proxied = 0;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/stream") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: 1\n\n");
      setTimeout(() => { res.end("data: [DONE]\n\n"); }, 20);
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, method: req.method }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // A forward proxy for plain http: it relays absolute-form requests.
  proxy = http.createServer((req, res) => {
    proxied++;
    const target = new URL(req.url!);
    const up = http.request({ host: target.hostname, port: target.port, path: target.pathname, method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode!, r.headers);
      r.pipe(res);
    });
    req.pipe(up);
  });
  await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
  proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((r) => server.close(r));
  await new Promise((r) => proxy.close(r));
});

describe("proxyAwareFetch over real sockets", () => {
  it("direct call answers (JSON body, POST)", async () => {
    const res = await proxyAwareFetch(`${base}/json`, { method: "POST", body: "{}" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, method: "POST" });
    expect(res).toBeInstanceOf(Response);
  });

  it("direct call streams", async () => {
    const res = await proxyAwareFetch(`${base}/stream`);
    expect(await res.text()).toContain("[DONE]");
  });

  it("goes through a connection proxy", async () => {
    // The proxy is on loopback; the SSRF guard allows that only when told to.
    vi.stubEnv("ALLOW_PRIVATE_PROVIDER_ENDPOINTS", "true");
    const before = proxied;
    const res = await proxyAwareFetch(`${base}/json`, {}, { connectionProxyEnabled: true, connectionProxyUrl: proxyUrl } as never);
    expect(res.status).toBe(200);
    expect(proxied).toBe(before + 1);
    vi.unstubAllEnvs();
  });
});
