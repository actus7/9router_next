import { resolveProbePlan, runProbePlan, type ProbeFetch } from "@/server/llm-gateway/probe/probeCredential";
import { getProviderConnectionById, updateProviderConnection } from "@/models";
import { resolveConnectionProxyConfig } from "@/lib/network/connectionProxy";
import { testProxyUrl } from "@/lib/network/proxyTest";
import { isOpenAICompatibleProvider, isAnthropicCompatibleProvider } from "@/shared/constants/providers";
import { getDefaultModel, PROVIDERS } from "@/server/llm-gateway/catalog";
import { buildOpencodeZenProbeRequest } from "@/server/llm-gateway/engine/executors/opencode";
import { opencodeGoValidationSession } from "@/server/llm-gateway/engine/executors/opencode-go";
import { KIMCHI_CONFIG } from "@/lib/oauth/constants/oauth";
import { testOAuthConnection } from "./oauthTestUtils";
import { fetchWithConnectionProxy } from "./providerTestTransport";
import type { ConnectionProxyConfig, TestResult } from "./providerTestTypes";

const KILO_GATEWAY_MODELS_URL = "https://api.kilo.ai/api/gateway/models";
const API_AIRFORCE_MODELS_URL = "https://api.airforce/v1/models";

interface SingleTestResult {
  ok: boolean;
  error: string | null;
  refreshed: boolean;
  latencyMs: number;
  testedAt: string;
  diagnosis?: Record<string, unknown>;
  statusCode?: number;
}

// Kilo documents its models endpoint as public. Probe it with the configured
// key so this connection has a real gateway reachability check without making
// a billable completion; key authorization is enforced on completion requests.
export async function testKiloGatewayConnection(apiKey: unknown, effectiveProxy: ConnectionProxyConfig | null = null): Promise<TestResult> {
  if (typeof apiKey !== "string" || apiKey.trim() === "") {
    return { ok: false, error: "Missing API key", refreshed: false };
  }

  try {
    const res = await fetchWithConnectionProxy(KILO_GATEWAY_MODELS_URL, {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
    }, effectiveProxy);
    return {
      ok: res.ok,
      error: res.ok ? null : `Kilo Gateway models request failed (${res.status})`,
      refreshed: false,
    };
  } catch (err) {
    return { ok: false, error: (err as Error).message, refreshed: false };
  }
}

export async function testApiAirforceConnection(apiKey: unknown, effectiveProxy: ConnectionProxyConfig | null = null): Promise<TestResult> {
  if (typeof apiKey !== "string" || apiKey.trim() === "") {
    return { ok: false, error: "Missing API key", refreshed: false };
  }

  try {
    const res = await fetchWithConnectionProxy(API_AIRFORCE_MODELS_URL, {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${apiKey}`,
        "HTTP-Referer": "https://endpoint-proxy.local",
        "X-Title": "Endpoint Proxy",
      },
    }, effectiveProxy);
    return {
      ok: res.ok,
      error: res.ok ? null : `Api Airforce models request failed (${res.status})`,
      refreshed: false,
    };
  } catch (err) {
    return { ok: false, error: (err as Error).message, refreshed: false };
  }
}

// ── Provider-family helpers for testApiKeyConnection ──────────────────────

/** Probe a URL with Bearer auth; success = res.ok. */
async function probeBearerGet(url: string, apiKey: string, proxy: ConnectionProxyConfig | null, errorMsg = "Invalid API key", requireSafeDestination = false): Promise<TestResult> {
  const res = await fetchWithConnectionProxy(url, { headers: { Authorization: `Bearer ${apiKey}` } }, proxy, requireSafeDestination);
  return { ok: res.ok, error: res.ok ? null : errorMsg, refreshed: false };
}


/** POST /chat/completions with caller-supplied headers and body. */
async function probeChatCompletions(
  url: string, headers: Record<string, string>, body: Record<string, unknown>,
  proxy: ConnectionProxyConfig | null, errorMsg = "Invalid API key", rejectStatuses: number[] = [401, 403],
): Promise<TestResult> {
  const res = await fetchWithConnectionProxy(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }, proxy);
  const ok = !rejectStatuses.includes(res.status);
  return { ok, error: ok ? null : errorMsg };
}

async function probePollinationsKey(apiKey: string, proxy: ConnectionProxyConfig | null): Promise<TestResult> {
  const res = await fetchWithConnectionProxy("https://gen.pollinations.ai/account/key", {
    headers: { Authorization: `Bearer ${apiKey}` },
  }, proxy);

  // A depleted Pollen balance proves the key is authenticated; retain it as an
  // active connection with a warning rather than marking it invalid. A 403 is
  // inconclusive because scoped keys may not access account introspection.
  if (res.ok) return { ok: true, error: null, refreshed: false };
  if (res.status === 402) return { ok: true, error: null, warning: "Pollinations key is valid, but its Pollen balance is exhausted.", refreshed: false };
  if (res.status === 403) return { ok: true, error: null, warning: "Pollinations could not verify this scoped key; it was kept active.", refreshed: false };
  return { ok: false, error: "Invalid Pollinations API key", refreshed: false };
}

// ── Entry point ──────────────────────────────────────────────────────────

async function testApiKeyConnection(connection: Record<string, unknown>, effectiveProxy: ConnectionProxyConfig | null = null): Promise<TestResult> {
  const provider = connection.provider as string;
  const apiKey = connection.apiKey as string;
  const psd = (connection.providerSpecificData || {}) as Record<string, unknown>;

  // OpenAI-compatible custom base: GET /models
  if (isOpenAICompatibleProvider(provider)) {
    if (!psd.baseUrl) return { ok: false, error: "Missing base URL", refreshed: false };
    try { return await probeBearerGet(`${(psd.baseUrl as string).replace(/\/$/, "")}/models`, apiKey, effectiveProxy, "Invalid API key or base URL", true); }
    catch (err) { return { ok: false, error: (err as Error).message, refreshed: false }; }
  }

  // Anthropic-compatible custom base: POST /v1/messages
  if (isAnthropicCompatibleProvider(provider)) {
    if (!psd.baseUrl) return { ok: false, error: "Missing base URL", refreshed: false };
    try {
      let mb = (psd.baseUrl as string).replace(/\/$/, "");
      if (mb.endsWith("/messages")) mb = mb.slice(0, -9);
      const model = (connection.defaultModel as string) || "claude-3-haiku-20240307";
      const res = await fetchWithConnectionProxy(`${mb}/v1/messages`, { method: "POST",
        headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json", "Authorization": `Bearer ${apiKey}` },
        body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: "user", content: "test" }] }) }, effectiveProxy, true);
      const ok = res.status !== 401 && res.status !== 403;
      return { ok, error: ok ? null : "Invalid API key or base URL" };
    } catch (err) { return { ok: false, error: (err as Error).message, refreshed: false }; }
  }

  try {
    // The registry-driven engine answers for every provider with a declared
    // plan, which replaced four lookup tables and most of the switch below.
    const plan = resolveProbePlan(provider);
    if (plan) {
      const send: ProbeFetch = (url, init) => plan.direct
        ? fetch(url, init)
        : fetchWithConnectionProxy(url, init, effectiveProxy);
      return await runProbePlan(provider, plan, apiKey, send);
    }

    // ── Remaining per-provider cases ─────────────────────────────────────
    switch (provider) {
      case "kilo-gateway": return testKiloGatewayConnection(apiKey, effectiveProxy);
      case "api-airforce": return testApiAirforceConnection(apiKey, effectiveProxy);
      case "pollinations": return probePollinationsKey(apiKey, effectiveProxy);
      case "cloudflare-ai": {
        if (!psd.accountId) return { ok: false, error: "Missing Account ID", refreshed: false };
        return probeChatCompletions(`https://api.cloudflare.com/client/v4/accounts/${psd.accountId}/ai/v1/chat/completions`,
          { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
          { model: getDefaultModel("cloudflare-ai"), messages: [{ role: "user", content: "test" }], max_tokens: 1 },
          effectiveProxy, "Invalid API token or Account ID", [401, 403, 404]);
      }
      case "azure": {
        const endpoint = ((psd.azureEndpoint as string) || "").replace(/\/$/, "");
        const deployment = (psd.deployment as string) || "gpt-4";
        const apiVersion = (psd.apiVersion as string) || "2024-10-01-preview";
        const azHeaders: Record<string, string> = { "api-key": apiKey, "Content-Type": "application/json" };
        if (psd.organization) azHeaders["OpenAI-Organization"] = psd.organization as string;
        return probeChatCompletions(`${endpoint}/openai/deployments/${deployment}/chat/completions?api-version=${apiVersion}`,
          azHeaders, { messages: [{ role: "user", content: "test" }], max_completion_tokens: 1 },
          effectiveProxy, "Invalid API key or Azure configuration");
      }
      case "gemini": return fetchWithConnectionProxy(`https://generativelanguage.googleapis.com/v1/models?key=${apiKey}`, {}, effectiveProxy)
        .then(r => ({ ok: r.ok, error: r.ok ? null : "Invalid API key", refreshed: false }));
      case "glm-cn": return probeChatCompletions("https://open.bigmodel.cn/api/coding/paas/v4/chat/completions",
        { "Authorization": `Bearer ${apiKey}` }, { model: "glm-4.7", max_tokens: 1, messages: [{ role: "user", content: "test" }] }, effectiveProxy);
      case "alicode": case "alicode-intl": case "alims-intl": {
        const aliUrl = provider === "alicode-intl" ? "https://coding-intl.dashscope.aliyuncs.com/v1/chat/completions"
          : provider === "alims-intl" ? "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions"
          : "https://coding.dashscope.aliyuncs.com/v1/chat/completions";
        return probeChatCompletions(aliUrl, { "Authorization": `Bearer ${apiKey}` },
          { model: getDefaultModel(provider), max_tokens: 1, messages: [{ role: "user", content: "test" }] }, effectiveProxy);
      }
      case "volcengine-ark": case "byteplus": return probeChatCompletions(PROVIDERS[provider]?.baseUrl as string,
        { "Authorization": `Bearer ${apiKey}` }, { model: getDefaultModel(provider), max_tokens: 1, messages: [{ role: "user", content: "test" }] }, effectiveProxy);
      case "opencode-go": return probeChatCompletions("https://opencode.ai/inference/go/openai/v1/chat/completions",
        { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}`, "x-opencode-session": opencodeGoValidationSession(apiKey) },
        { model: getDefaultModel("opencode-go"), messages: [{ role: "user", content: "ping" }], max_tokens: 1, stream: false }, effectiveProxy);
      case "opencode": {
        // Free Zen tier fingerprint (shared with the executor/probe builder).
        const probe = buildOpencodeZenProbeRequest();
        return probeChatCompletions(probe.url, probe.headers, probe.body, effectiveProxy, "OpenCode free tier rejected the probe fingerprint");
      }
      case "blackbox": return probeBearerGet(
        `${((PROVIDERS["blackbox"]?.baseUrl as string)?.replace(/\/chat\/completions$/, "") || "https://api.blackbox.ai/v1")}/models`, apiKey, effectiveProxy);
      case "qoder": {
        const raw = (apiKey as string) || "";
        const pat = raw.startsWith("pt-") ? raw : `pt-${raw}`;
        const exRes = await fetchWithConnectionProxy("https://openapi.qoder.sh/api/v1/jobToken/exchange", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json", "Cosy-Version": "1.0.1", "Cosy-ClientType": "5" },
          body: JSON.stringify({ personal_token: pat }),
        }, effectiveProxy);
        return { ok: exRes.ok, error: exRes.ok ? null : "Invalid Personal Access Token" };
      }
      case "llm7": return probeBearerGet(
        `${((psd.baseUrl as string) || "https://api.llm7.io/v1").replace(/\/$/, "")}/models`, apiKey, effectiveProxy, "Invalid API key or base URL", true);
      case "kimchi": return fetchWithConnectionProxy(
        (KIMCHI_CONFIG.validationUrl as string) || "https://api.cast.ai/v1/llm/openai/supported-providers",
        { method: "GET", headers: { Accept: "application/json", Authorization: `Bearer ${apiKey}`, "User-Agent": "kimchi/0.1.40" } }, effectiveProxy)
        .then(r => ({ ok: r.ok, error: r.ok ? null : "Invalid API key", refreshed: false }));
      case "naga-ac": case "naga": return fetchWithConnectionProxy(
        (PROVIDERS["naga-ac"]?.validateUrl as string) || "https://api.naga.ac/v1/models",
        { headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {} }, effectiveProxy)
        .then(r => ({ ok: r.ok, error: r.ok ? null : "Invalid API key or base URL", refreshed: false }));
      case "kilocode": case "kc": {
        const kiloBase = ((PROVIDERS["kilocode"]?.baseUrl as string) || "https://api.kilo.ai/api/openrouter/chat/completions").replace(/\/chat\/completions$/, "");
        return probeChatCompletions(`${kiloBase}/chat/completions`, { "Authorization": `Bearer ${apiKey}` },
          { model: (connection.defaultModel as string) || "openrouter/auto", max_tokens: 1, messages: [{ role: "user", content: "test" }] }, effectiveProxy);
      }
      default: return testGenericOpenAiCompatibleConnection(connection, effectiveProxy);
    }
  } catch (err) {
    return { ok: false, error: (err as Error).message, refreshed: false };
  }
}

/**
 * Generic fallback for apikey/freeTier providers with no dedicated case above
 * (config-driven from PROVIDERS, mirroring validateGenericOpenAiCompatible in
 * /api/providers/validate — that route already covers new-key validation, but
 * the "Test Connection" button on an existing connection routes through this
 * switch's default, which previously just hardcoded failure for every
 * provider not individually listed).
 */
async function testGenericOpenAiCompatibleConnection(connection: Record<string, unknown>, effectiveProxy: ConnectionProxyConfig | null = null): Promise<TestResult> {
  const provider = connection.provider as string;
  const cfg = PROVIDERS[provider] as Record<string, unknown> | undefined;
  if (!cfg || cfg.format !== "openai" || !cfg.baseUrl) {
    return { ok: false, error: "Provider test not supported", refreshed: false };
  }
  if (cfg.noAuth) {
    return { ok: true, error: null, refreshed: false };
  }

  const headers: Record<string, string> = { "Content-Type": "application/json", ...((cfg.headers as Record<string, string>) || {}) };
  if (cfg.authHeader === "x-api-key") headers["X-API-Key"] = connection.apiKey as string;
  else headers["Authorization"] = `Bearer ${connection.apiKey}`;

  // Try /models first (fast GET), fallback to a minimal chat probe on ambiguous response.
  const modelsUrl = (cfg.validateUrl as string) || (cfg.baseUrl as string).replace(/\/chat\/completions$/, "/models").replace(/\/chatbot$/, "/models");
  try {
    const probeRes = await fetchWithConnectionProxy(modelsUrl, { headers, signal: AbortSignal.timeout(8000) }, effectiveProxy);
    if (probeRes.status === 401 || probeRes.status === 403) {
      return { ok: false, error: "Invalid API key", refreshed: false };
    }
    if (probeRes.ok) return { ok: true, error: null, refreshed: false };
  } catch { /* fall through to chat probe */ }

  const defaultModel = (connection.defaultModel as string) || getDefaultModel(provider) || "test";
  const chatRes = await fetchWithConnectionProxy(cfg.baseUrl as string, {
    method: "POST",
    headers,
    body: JSON.stringify({ model: defaultModel, messages: [{ role: "user", content: "ping" }], max_tokens: 1 }),
    signal: AbortSignal.timeout(10000),
  }, effectiveProxy);
  const ok = chatRes.status !== 401 && chatRes.status !== 403;
  return { ok, error: ok ? null : "Invalid API key", refreshed: false };
}

/**
 * Test a noAuth provider directly by probing its HTTP endpoint.
 * Used by batch-test "free" mode to cover providers that have no connection record.
 */
export async function testNoAuthProvider(providerId: string): Promise<{ ok: boolean; error: string | null; latencyMs: number }> {
  const config = PROVIDERS[providerId];
  if (!config) return { ok: false, error: "Provider not configured in gateway", latencyMs: 0 };

  const validateUrl = config.validateUrl as string | undefined;
  const baseUrl = config.baseUrl as string | undefined;
  const candidates = [validateUrl, baseUrl].filter(Boolean) as string[];

  for (const testUrl of candidates) {
    if (!testUrl.startsWith("http://") && !testUrl.startsWith("https://")) continue;
    const start = Date.now();
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      void (await fetch(testUrl, {
        method: "GET",
        signal: controller.signal,
        headers: { "User-Agent": "ModelHub-BatchTest/1.0" },
      }));
      clearTimeout(timer);
      const latencyMs = Date.now() - start;
      // Any HTTP response means the endpoint is reachable
      return { ok: true, error: null, latencyMs };
    } catch {
      // try next candidate
    }
  }

  return { ok: false, error: "No testable HTTP endpoint", latencyMs: 0 };
}

/**
 * Test a single connection by ID, update DB, and return result.
 */
export async function testSingleConnection(id: string): Promise<SingleTestResult> {
  const connection = await getProviderConnectionById(id);
  if (!connection) return { ok: false, error: "Connection not found", refreshed: false, latencyMs: 0, testedAt: new Date().toISOString() };

  const effectiveProxy = await resolveConnectionProxyConfig((connection.providerSpecificData || {}) as Record<string, unknown>);

  if (effectiveProxy.connectionProxyEnabled && effectiveProxy.connectionProxyUrl && !effectiveProxy.vercelRelayUrl) {
    const proxyResult = await testProxyUrl({ proxyUrl: effectiveProxy.connectionProxyUrl });
    if (!proxyResult.ok) {
      const proxyError = proxyResult.error || `Proxy test failed with status ${proxyResult.status}`;
      await updateProviderConnection(id, {
        testStatus: "error",
        lastError: proxyError,
        lastErrorAt: new Date().toISOString(),
      });
      return { ok: false, error: proxyError, latencyMs: 0, testedAt: new Date().toISOString() , refreshed: false };
    }
  }

  const start = Date.now();
  let result: TestResult;

  if (connection.authType === "apikey" || connection.authType === "cookie") {
    result = await testApiKeyConnection(connection as unknown as Record<string, unknown>, effectiveProxy);
  } else {
    result = await testOAuthConnection(connection as unknown as Record<string, unknown>, effectiveProxy);
  }

  const latencyMs = Date.now() - start;

  // Soft success (e.g. Grok CLI 402 spending-limit): credentials are good, account is
  // out of credits. Keep testStatus active; surface the message as lastError so the
  // dashboard can show a warning without marking the connection broken.
  const softWarning = result.ok && (result.warning || result.error);
  const updateData: Record<string, unknown> = {
    testStatus: result.ok ? "active" : "error",
    lastError: result.ok ? (softWarning || null) : result.error,
    lastErrorAt: result.ok
      ? softWarning
        ? new Date().toISOString()
        : null
      : new Date().toISOString(),
    // A proven-working credential must also clear the dispatcher's penalty.
    // Leaving these behind showed the operator "active" while account
    // selection still had the connection backed off. The failing path leaves
    // them alone: the runtime owns them, and a failed probe is not a backoff.
    ...(result.ok ? { errorCode: null, backoffLevel: 0 } : {}),
  };

  if (result.refreshed && result.newTokens) {
    if (result.newTokens.accessToken) updateData.accessToken = result.newTokens.accessToken;
    if (result.newTokens.refreshToken) updateData.refreshToken = result.newTokens.refreshToken;
    if (result.newTokens.idToken) updateData.idToken = result.newTokens.idToken;
    if (result.newTokens.lastRefreshAt) updateData.lastRefreshAt = result.newTokens.lastRefreshAt;
    if (result.newTokens.expiresIn) updateData.expiresIn = result.newTokens.expiresIn;
    if (result.newTokens.expiresIn) {
      updateData.expiresAt = new Date(Date.now() + (result.newTokens.expiresIn as number) * 1000).toISOString();
    } else if (result.newTokens.expiresAt) {
      updateData.expiresAt = result.newTokens.expiresAt;
    }
    if (result.newTokens.providerSpecificData) {
      updateData.providerSpecificData = {
        ...((connection.providerSpecificData as Record<string, unknown>) || {}),
        ...(result.newTokens.providerSpecificData as Record<string, unknown>),
      };
    }
  }

  await updateProviderConnection(id, updateData);

  return { ok: result.ok, error: result.error, refreshed: !!result.refreshed, latencyMs, testedAt: new Date().toISOString() };
}
