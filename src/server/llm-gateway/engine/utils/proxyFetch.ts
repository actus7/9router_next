import { MEMORY_CONFIG } from "../config/runtimeConfig";
import { assertProxyEndpointAllowed } from "@/server/security/providerEndpoint";
import { applyClaudeCliVersion, ensureClaudeCliVersion, hasClaudeCliHeader } from "./claudeCliVersion";

const originalFetch = globalThis.fetch;
const proxyDispatchers = new Map();

// ─── TLS fingerprinting via got-scraping (browser-like JA3) ───────────────
// Disabled: not in use. Kept commented for future re-enable.
// Restore the original block to re-enable per-host JA3 spoofing.
/*
let _gotScraping = null;
let _gotScrapingChecked = false;
const _gotScrapingLoggedHosts = new Set();

async function getGotScraping() {
  if (_gotScrapingChecked) return _gotScraping;
  _gotScrapingChecked = true;
  try {
    const mod = await import("got-scraping");
    _gotScraping = typeof mod.gotScraping === "function" ? mod.gotScraping : null;
    if (_gotScraping) dbg("TLS", "got-scraping loaded (browser-like JA3 enabled)");
  } catch (e) {
    console.warn(`[ProxyFetch] got-scraping unavailable, falling back to native fetch: ${e.message}`);
    _gotScraping = null;
  }
  return _gotScraping;
}

async function gotScrapingFetch(url, options) {
  const gs = await getGotScraping();
  if (!gs) return null;

  const method = (options.method || "GET").toUpperCase();
  const headersInit = options.headers || {};
  const headers = headersInit instanceof Headers
    ? Object.fromEntries(headersInit.entries())
    : { ...headersInit };

  return new Promise((resolve, reject) => {
    let settled = false;
    const stream = gs.stream({
      url,
      method,
      headers,
      body: method === "GET" || method === "HEAD" ? undefined : options.body,
      throwHttpErrors: false,
      retry: { limit: 0 },
      timeout: { request: undefined },
      followRedirect: false,
      decompress: true,
    });

    if (options.signal) {
      const onAbort = () => { try { stream.destroy(new Error("aborted")); } catch { } };
      if (options.signal.aborted) onAbort();
      else options.signal.addEventListener("abort", onAbort, { once: true });
    }

    stream.once("response", (res) => {
      if (settled) return;
      settled = true;
      const resHeaders = new Headers();
      for (const [k, v] of Object.entries(res.headers || {})) {
        if (Array.isArray(v)) v.forEach((x) => resHeaders.append(k, String(x)));
        else if (v != null) resHeaders.set(k, String(v));
      }
      const body = Readable.toWeb(stream);
      resolve(new Response(body, { status: res.statusCode, statusText: res.statusMessage || "", headers: resHeaders }));
    });

    stream.once("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

async function tryGotScrapingFetch(url, options) {
  try {
    const res = await gotScrapingFetch(url, options);
    if (res) {
      try {
        const host = new URL(typeof url === "string" ? url : url.toString()).hostname;
        if (!_gotScrapingLoggedHosts.has(host)) {
          _gotScrapingLoggedHosts.add(host);
          dbg("TLS", `using got-scraping for ${host}`);
        }
      } catch { }
    }
    return res;
  } catch (e) {
    console.warn(`[ProxyFetch] got-scraping request failed, fallback to native fetch: ${e.message}`);
    return null;
  }
}
*/

function normalizeString(value: unknown): string {
  if (value === undefined || value === null) return "";
  return String(value).trim();
}

/**
 * Resolve real IP using Google DNS (bypass system DNS)
 */

function shouldBypassByNoProxy(targetUrl: string, noProxyValue: unknown): boolean {
  const noProxy = normalizeString(noProxyValue);
  if (!noProxy) return false;

  let hostname;
  try { hostname = new URL(targetUrl).hostname.toLowerCase(); } catch { return false; }
  const patterns = noProxy.split(",").map((p) => p.trim().toLowerCase()).filter(Boolean);

  return patterns.some((pattern) => {
    if (pattern === "*") return true;
    if (pattern.startsWith(".")) return hostname.endsWith(pattern) || hostname === pattern.slice(1);
    return hostname === pattern || hostname.endsWith(`.${pattern}`);
  });
}

/**
 * Get proxy URL from environment
 */
function getEnvProxyUrl(targetUrl: string): string | undefined {
  const noProxy = process.env.NO_PROXY || process.env.no_proxy;
  if (shouldBypassByNoProxy(targetUrl, noProxy)) return undefined;

  let protocol;
  try { protocol = new URL(targetUrl).protocol; } catch { return undefined; }

  if (protocol === "https:") {
    return process.env.HTTPS_PROXY || process.env.https_proxy ||
      process.env.ALL_PROXY || process.env.all_proxy;
  }

  return process.env.HTTP_PROXY || process.env.http_proxy ||
    process.env.ALL_PROXY || process.env.all_proxy;
}

/**
 * Normalize proxy URL (allow host:port)
 */
function normalizeProxyUrl(proxyUrl: unknown): string | null {
  const normalizedInput = normalizeString(proxyUrl);
  if (!normalizedInput) return null;

  try {

    new URL(normalizedInput);
    return normalizedInput;
  } catch {
    // Allow "127.0.0.1:7890" style values
    return `http://${normalizedInput}`;
  }
}

interface ProxyOptions {
  enabled?: boolean;
  connectionProxyEnabled?: boolean;
  url?: string;
  connectionProxyUrl?: string;
  noProxy?: string;
  connectionNoProxy?: string;
  vercelRelayUrl?: string;
  strictProxy?: boolean;
  [key: string]: unknown;
}

function resolveConnectionProxyUrl(targetUrl: string, proxyOptions: ProxyOptions | null): string | null {
  const enabled = proxyOptions?.enabled === true || proxyOptions?.connectionProxyEnabled === true;
  if (!enabled) return null;

  const proxyUrlRaw = normalizeString(proxyOptions?.url ?? proxyOptions?.connectionProxyUrl);
  if (!proxyUrlRaw) return null;

  const noProxy = normalizeString(proxyOptions?.noProxy ?? proxyOptions?.connectionNoProxy);
  if (noProxy && shouldBypassByNoProxy(targetUrl, noProxy)) return null;

  return normalizeProxyUrl(proxyUrlRaw);
}

/**
 * Create proxy dispatcher lazily (undici-compatible)
 */
async function getDispatcher(proxyUrl: string) {
  const normalized = normalizeProxyUrl(proxyUrl);
  if (!normalized) return null;

  if (!proxyDispatchers.has(normalized)) {
    // Evict oldest entry if max size reached
    if (proxyDispatchers.size >= MEMORY_CONFIG.proxyDispatchersMaxSize) {
      proxyDispatchers.delete(proxyDispatchers.keys().next().value);
    }
    const { ProxyAgent } = await import("undici");
    proxyDispatchers.set(normalized, new ProxyAgent({ uri: normalized }));
  }

  return proxyDispatchers.get(normalized);
}

/**
 * Create HTTPS request with manual socket connection (bypass DNS)
 */

function isAbortError(error: unknown): boolean {
  const err = error as { name?: string; code?: string; cause?: { name?: string; code?: string } } | null;
  return err?.name === "AbortError" || err?.cause?.name === "AbortError"
    || err?.code === "ABORT_ERR" || err?.cause?.code === "ABORT_ERR";
}

/**
 * Transport for the direct (no proxy) leg — an executor whose upstream gates on
 * the TLS handshake brings its own. One marked `proxyCapable` also carries the
 * proxy itself: undici's ProxyAgent would put Node's TLS back on the wire.
 */
export type DirectFetch = ((url: string, init: RequestInit, proxyUrl?: string) => Promise<Response>) & { proxyCapable?: boolean };

export async function proxyAwareFetch(url: string | URL, fetchOptions: RequestInit & { dispatcher?: unknown; directFetch?: DirectFetch } = {}, proxyOptions: ProxyOptions | null = null): Promise<Response> {
  const { directFetch, ...rest } = fetchOptions;
  let options: RequestInit & { dispatcher?: unknown } = rest;
  const targetUrl = typeof url === "string" ? url : url.toString();
  // Every claude-cli/x.y.z leaves with the live Claude Code version (refreshed in the background).
  if (hasClaudeCliHeader(options.headers)) {
    void ensureClaudeCliVersion(originalFetch);
    options = { ...options, headers: applyClaudeCliVersion(options.headers) };
  }

  // Vercel relay: forward request via relay headers
  const vercelRelayUrl = normalizeString(proxyOptions?.vercelRelayUrl);
  if (vercelRelayUrl) {
    assertProxyEndpointAllowed(vercelRelayUrl);
    const parsed = new URL(targetUrl);
    const relayHeaders: Record<string, string> = {
      ...((options.headers as Record<string, string>) || {}),
      "x-relay-target": `${parsed.protocol}//${parsed.host}`,
      "x-relay-path": `${parsed.pathname}${parsed.search}`,
    };
    return originalFetch(vercelRelayUrl, { ...options, headers: relayHeaders });
  }

  const connectionProxyUrl = resolveConnectionProxyUrl(targetUrl, proxyOptions);
  // Only the account-supplied proxy is checked; the env proxy is operator config.
  if (connectionProxyUrl) assertProxyEndpointAllowed(connectionProxyUrl);
  const envProxyUrl = connectionProxyUrl ? null : normalizeProxyUrl(getEnvProxyUrl(targetUrl));
  const proxyUrl = connectionProxyUrl || envProxyUrl;

  if (proxyUrl) {
    try {
      if (directFetch?.proxyCapable) return await directFetch(targetUrl, options, proxyUrl);
      const dispatcher = await getDispatcher(proxyUrl);
      return await dispatcherFetch(url, options, dispatcher);
    } catch (proxyError: unknown) {
      const proxyErrMsg = proxyError instanceof Error ? proxyError.message : String(proxyError);
      // If strictProxy is enabled, fail hard instead of falling back to direct
      if (proxyOptions?.strictProxy === true) {
        throw new Error(`[ProxyFetch] Proxy required but failed (strictProxy=true): ${proxyErrMsg}`);
      }
      // The caller went away: retrying direct would fire a second full upstream
      // request — a second generation, a second charge — for nobody.
      if (isAbortError(proxyError)) throw proxyError;
      // A proxy attached to *this connection* is part of the account's identity:
      // the provider ties the session to that egress IP. Silently re-issuing the
      // request from the server's own address is what gets the account flagged,
      // so a per-connection proxy never falls back, whatever strictProxy says.
      if (connectionProxyUrl) {
        throw new Error(`[ProxyFetch] Connection proxy failed and direct would leak the real IP: ${proxyErrMsg}`);
      }
      console.warn(`[ProxyFetch] Proxy failed, falling back to direct: ${proxyErrMsg}`);
      // "Direct" means the provider's own transport when it has one: Node's
      // TLS here would read as a 429 "out of quota" on a TLS-gated provider.
      return directFetch ? directFetch(targetUrl, options) : originalFetch(url, options);
    }
  }

  // A proxy or relay above takes priority and bypasses directFetch: on a
  // TLS-gated provider that path is refused again (see opencodeTlsClient).
  if (directFetch) return directFetch(targetUrl, options);
  return directFetchWithFreshRetry(url, options);
}

// A pooled keep-alive socket that an edge dropped without a RST (Cloudflare,
// NVIDIA NIM behind AWS Global Accelerator) fails the next request before any
// header. undici evicts the dead socket, so one replay dials a fresh one. DNS,
// refused and TLS failures are not stale sockets and are never replayed; a bare
// "fetch failed" is excluded on purpose: the upstream may already hold the
// request, and a replay would bill it twice.
const STALE_SOCKET_CODES = new Set(["UND_ERR_SOCKET", "ECONNRESET", "EPIPE"]);
const STALE_SOCKET_TEXT = ["other side closed", "socket hang up"];

function isStaleSocketError(error: unknown): boolean {
  const err = error as { name?: string; code?: string; message?: string; cause?: { code?: string; message?: string } } | null;
  if (!err || isAbortError(err)) return false;
  const code = err.cause?.code || err.code || "";
  if (STALE_SOCKET_CODES.has(code)) return true;
  if (code) return false;
  const text = `${err.message || ""} ${err.cause?.message || ""}`.toLowerCase();
  return STALE_SOCKET_TEXT.some((s) => text.includes(s));
}

// Only a body that can be sent again verbatim: never a stream.
function isReplayableBody(body: unknown): boolean {
  return body == null || typeof body === "string" || body instanceof URLSearchParams || body instanceof ArrayBuffer || ArrayBuffer.isView(body);
}

function freshRetryEnabled(): boolean {
  return !["off", "0", "false", "no"].includes(String(process.env.FETCH_FRESH_RETRY ?? "").trim().toLowerCase());
}

// Node 22's built-in fetch bundles undici 6; the `undici` package is v8, and its
// dispatchers (the connection/pool ProxyAgent) fail there with "invalid
// onRequestStart method". A v8 dispatcher therefore travels with v8's own fetch, and the answer is re-wrapped as a
// global Response so callers never see a second Response class.
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);
let undiciFetch: ((url: string | URL, init: Record<string, unknown>) => Promise<Response>) | null = null;

async function dispatcherFetch(url: string | URL, options: RequestInit & { dispatcher?: unknown }, dispatcher: unknown): Promise<Response> {
  undiciFetch ??= (await import("undici")).fetch as unknown as typeof undiciFetch;
  const res = await undiciFetch!(url, { ...options, dispatcher } as Record<string, unknown>);
  const body = NULL_BODY_STATUSES.has(res.status) ? null : res.body;
  return new Response(body as BodyInit | null, { status: res.status, statusText: res.statusText, headers: new Headers(res.headers as unknown as HeadersInit) });
}

/**
 * Direct leg, on the global fetch (so anything that patches it still sees every
 * call): one replay when a pooled socket was dead.
 */
async function directFetchWithFreshRetry(url: string | URL, options: RequestInit & { dispatcher?: unknown }): Promise<Response> {
  try {
    return await originalFetch(url, options);
  } catch (error) {
    if (options.signal?.aborted || !isReplayableBody(options.body) || !freshRetryEnabled() || !isStaleSocketError(error)) throw error;
    return originalFetch(url, options);
  }
}

/**
 * Patched global fetch with env-proxy support
 */
async function patchedFetch(url: string | URL | Request, options: RequestInit = {}) {
  const fetchUrl: string | URL = url instanceof Request ? url.url : url;
  return proxyAwareFetch(fetchUrl, options, null);
}

// Idempotency guard — only patch once to avoid wrapping multiple times
if (globalThis.fetch !== patchedFetch) {
  globalThis.fetch = patchedFetch;
}
