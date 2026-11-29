import { getSettings } from "@/lib/db/repos/settingsRepo";
import { getProviderConnections, updateProviderConnection } from "@/lib/db/repos/connectionsRepo";
import { getProxyPools } from "@/lib/db/repos/proxyPoolsRepo";
import { validateApiKey } from "@/lib/db/repos/apiKeysRepo";
import { getActiveModelAvailability, setModelAvailability, clearModelAvailability } from "@/lib/db/repos/modelAvailabilityRepo";
import { resolveConnectionProxyConfig, pickProxyPoolId } from "@/lib/network/connectionProxy";
import { formatRetryAfter, checkFallbackError, isClientRequestError } from "@/server/llm-gateway/engine/services/accountFallback";
import { MAX_RATE_LIMIT_COOLDOWN_MS } from "@/server/llm-gateway/engine/config/errorConfig";
import type { ErrorJudgement } from "@/server/llm-gateway/engine/host/errorJudge";
import { resolveProviderId, FREE_PROVIDERS, isAnonymousFreeModel } from "@/shared/constants/providers";
import * as log from "../utils/logger";
import { antigravityQuotaBlockedUntil } from "./antigravityQuota";
import { noteBenchFailure, noteBenchSuccess } from "./modelBench";
import { tryCurrentTenantId } from "@/lib/db/tenant";
import type { Connection, Settings } from "@/lib/data-access";

// Account selection mutates round-robin bookkeeping (lastUsedAt,
// consecutiveUseCount), so concurrent picks for the same provider must
// serialize. Keyed by account *and* provider: the connections being rotated
// belong to one account, so two accounts share no state — keying by provider
// alone made one busy account's traffic serialize everybody else's picks for
// the same provider.
const selectionLocks = new Map<string, Promise<void>>();

async function acquireSelectionLock(providerId: string): Promise<() => void> {
  const key: string = `${tryCurrentTenantId() ?? "-"}:${providerId}`;
  const previous: Promise<void> = selectionLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current: Promise<void> = new Promise<void>((resolve) => { release = resolve; });
  selectionLocks.set(key, current);
  await previous;
  return (): void => {
    release();
    // Only the last waiter clears the slot, so the map does not grow per call.
    if (selectionLocks.get(key) === current) selectionLocks.delete(key);
  };
}

export const __test__ = { acquireSelectionLock };

const GITHUB_MONTHLY_USAGE_LIMIT: string = "you've reached your additional usage limit for your plan";

function githubMonthlyResetMs(status: number, errorText: string, provider: string, judged?: ErrorJudgement | null): number | null {
  if (resolveProviderId(provider) !== "github" || Number(status) !== 402) return null;
  // Jev-first on the detection only: the judge's `github_monthly` kind stands
  // in for the keyword match, and the keyword stays as the fallback. The next
  // 1st-of-month date is still computed here — the judge classifies, it does
  // not do calendar arithmetic.
  const keywordHit = String(errorText || "").toLowerCase().includes(GITHUB_MONTHLY_USAGE_LIMIT);
  if (!keywordHit && judged?.kind !== "github_monthly") return null;
  const now: Date = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
}

export interface CredentialsResult extends Record<string, unknown> {
  id?: string;
  authType?: string;
  apiKey?: string;
  accessToken?: string;
  refreshToken?: string;
  idToken?: string;
  expiresAt?: string;
  expiresIn?: number;
  lastRefreshAt?: string;
  projectId?: string;
  connectionName?: string;
  copilotToken?: string;
  providerSpecificData?: Record<string, unknown>;
  connectionId?: string;
  testStatus?: string;
  lastError?: string;
  _connection?: Record<string, unknown>;
  allRateLimited?: boolean;
  retryAfter?: number;
  retryAfterHuman?: string;
  lastErrorCode?: number;
  isActive?: boolean;
}

interface ProviderStrategy extends Record<string, unknown> {
  fallbackStrategy?: string;
  rotateStrategy?: string;
  proxyPoolId?: string;
  stickyRoundRobinLimit?: number;
}

interface AuthSettings extends Settings {
  providerStrategies: Record<string, ProviderStrategy>;
  fallbackStrategy?: string;
}

interface AuthConnection extends Connection {
  accessToken?: string;
  apiKey?: string;
  backoffLevel?: number;
  consecutiveUseCount?: number;
  displayName?: string;
  errorCode?: number;
  expiresAt?: string;
  expiresIn?: number;
  idToken?: string;
  lastError?: string;
  lastRefreshAt?: string;
  lastUsedAt?: string;
  projectId?: string;
  providerSpecificData?: Record<string, unknown>;
  refreshToken?: string;
  testStatus?: string;
}

interface AuthProxyPool extends Record<string, unknown> {
  id: string;
  proxyUrl?: string;
}

interface ResolvedProxyConfig {
  connectionNoProxy?: string;
  connectionProxyEnabled?: boolean;
  connectionProxyUrl?: string;
  proxyPoolId?: string;
  vercelRelayUrl?: string;
}

interface GetCredentialsOptions {
  /** Soft: used when available, otherwise any other account of the provider. */
  preferredConnectionId?: string;
  /** Strict: this account or none — a locked one answers `allRateLimited`, never another account. */
  onlyConnectionId?: string;
}

/**
 * The synthetic credential for a provider that needs no account: the executor
 * sends no Authorization header for it, and the operator's proxy strategy for
 * the provider still applies.
 */
async function publicCredentials(providerId: string): Promise<CredentialsResult> {
  const settings = await getSettings() as AuthSettings;
  const override: ProviderStrategy = settings.providerStrategies[providerId] || {};
  const strategy: string = override.rotateStrategy || "none";
  let pickedId: string | null = override.proxyPoolId || null;
  if (strategy !== "none") {
    const allPools = await getProxyPools({ isActive: true }) as AuthProxyPool[];
    const poolIds = allPools.filter((pool) => Boolean(pool.proxyUrl)).map((pool) => pool.id);
    pickedId = pickProxyPoolId(poolIds, strategy, providerId);
  }
  const resolvedProxy = await resolveConnectionProxyConfig({ proxyPoolId: pickedId || "" }) as ResolvedProxyConfig;
  return {
    id: "noauth",
    connectionName: "Public",
    isActive: true,
    accessToken: "public",
    providerSpecificData: {
      connectionProxyEnabled: resolvedProxy.connectionProxyEnabled,
      connectionProxyUrl: resolvedProxy.connectionProxyUrl,
      connectionNoProxy: resolvedProxy.connectionNoProxy,
      connectionProxyPoolId: resolvedProxy.proxyPoolId || null,
      vercelRelayUrl: resolvedProxy.vercelRelayUrl || "",
    },
  };
}

function byLastUsed(direction: 1 | -1): (a: AuthConnection, b: AuthConnection) => number {
  return (a, b) => {
    if (!a.lastUsedAt && !b.lastUsedAt) return (a.priority || 999) - (b.priority || 999);
    if (!a.lastUsedAt) return direction;
    if (!b.lastUsedAt) return -direction;
    return direction * (new Date(b.lastUsedAt).getTime() - new Date(a.lastUsedAt).getTime());
  };
}

/**
 * The round-robin read-modify-write, and the only part of a pick that holds
 * the selection lock. The connections are re-read inside it: the copy read
 * before the lock may predate the bookkeeping the previous holder just wrote,
 * and picking from it is how two concurrent requests both land on one account.
 */
async function pickRoundRobin(
  providerId: string,
  available: AuthConnection[],
  stickyLimit: number,
): Promise<AuthConnection> {
  const release: () => void = await acquireSelectionLock(providerId);
  try {
    const availableIds: Set<string> = new Set(available.map((connection) => connection.id));
    const fresh = (await getProviderConnections({ provider: providerId, isActive: true }) as AuthConnection[])
      .filter((connection) => availableIds.has(connection.id));
    const candidates: AuthConnection[] = fresh.length > 0 ? fresh : available;

    const current = [...candidates].sort(byLastUsed(1))[0];
    const currentCount: number = current?.consecutiveUseCount || 0;
    if (current && current.lastUsedAt && currentCount < stickyLimit) {
      await updateProviderConnection(current.id, {
        lastUsedAt: new Date().toISOString(),
        consecutiveUseCount: currentCount + 1
      });
      return current;
    }
    const oldest = [...candidates].sort(byLastUsed(-1))[0];
    await updateProviderConnection(oldest.id, {
      lastUsedAt: new Date().toISOString(),
      consecutiveUseCount: 1
    });
    return oldest;
  } finally {
    release();
  }
}

/**
 * Get provider credentials from localDb
 */
export async function getProviderCredentials(
  provider: string,
  excludeConnectionIds: Set<string> | string | null = null,
  model: string | null = null,
  options: GetCredentialsOptions = {}
): Promise<CredentialsResult | null> {
  const excludeSet: Set<string> = excludeConnectionIds instanceof Set
    ? excludeConnectionIds
    : (excludeConnectionIds ? new Set([excludeConnectionIds]) : new Set());
  const preferredConnectionId: string | null = options?.preferredConnectionId || null;
  const providerId: string = resolveProviderId(provider);

  if (FREE_PROVIDERS[providerId]?.noAuth) return await publicCredentials(providerId);

  // Independent reads, so they go out together; neither needs the lock.
  const [connectionRows, rawSettings] = await Promise.all([
    getProviderConnections({ provider: providerId, isActive: true }),
    getSettings(),
  ]);
  const onlyConnectionId: string | null = options?.onlyConnectionId || null;
  const connections = (connectionRows as AuthConnection[]).filter((connection) => !onlyConnectionId || connection.id === onlyConnectionId);
  const settings = rawSettings as AuthSettings;
  log.debug("AUTH", `${provider} | total connections: ${connections.length}, excludeIds: ${excludeSet.size > 0 ? [...excludeSet].join(",") : "none"}, model: ${model || "any"}`);

  if (connections.length === 0) {
    // An account's own Kilo key always wins; with none, the free models are
    // still reachable anonymously — which is what makes Kilo's router the
    // credential-free default.
    if (!onlyConnectionId && isAnonymousFreeModel(providerId, model)) return await publicCredentials(providerId);
    log.warn("AUTH", `No credentials for ${provider}`);
    return null;
  }

  const activeAvailability = await getActiveModelAvailability(connections.map((connection) => connection.id), model);
  const availabilityByConnection = new Map(activeAvailability.map((availability) => [availability.connectionId, availability]));
  // Antigravity's live quota cache is lazy: only filled after an account answers 409/429.
  const quotaBlockedUntil = (connectionId: string): string | null =>
    providerId === "antigravity" && model ? antigravityQuotaBlockedUntil(connectionId, model) : null;
  const availableConnections = connections.filter((connection) => {
    if (excludeSet.has(connection.id)) return false;
    if (availabilityByConnection.has(connection.id)) return false;
    const blockedUntil = quotaBlockedUntil(connection.id);
    if (blockedUntil) {
      log.info("AG_QUOTA", `${connection.id.slice(0, 8)} | CACHE_BLOCK ${model} — skip upstream until ${blockedUntil}`);
      return false;
    }
    return true;
  });

  log.debug("AUTH", `${provider} | available: ${availableConnections.length}/${connections.length}`);
  connections.forEach((connection) => {
    const excluded: boolean = excludeSet.has(connection.id);
    const availability = availabilityByConnection.get(connection.id);
    const locked: boolean = Boolean(availability);
    if (excluded || locked) {
      const lockUntil = availability?.until;
      log.debug("AUTH", `  → ${connection.id.slice(0, 8)} | ${excluded ? "excluded" : ""} ${locked ? `modelLocked(${model}) until ${lockUntil}` : ""}`);
    }
  });

  if (availableConnections.length === 0) {
    const lockedConns = connections.filter((connection) => availabilityByConnection.has(connection.id));
    const expiries = lockedConns.map((connection) => availabilityByConnection.get(connection.id)?.until).filter((expiry): expiry is string => Boolean(expiry));
    for (const connection of connections) {
      const blockedUntil = quotaBlockedUntil(connection.id);
      if (blockedUntil) expiries.push(blockedUntil);
    }
    const earliest: string | null = expiries.sort()[0] || null;
    if (earliest) {
      // Report the error of the account that unlocks first, not of whichever
      // account happened to sort first in the connection list.
      const earliestConn = lockedConns.find(
        (connection) => availabilityByConnection.get(connection.id)?.until === earliest
      ) ?? lockedConns[0];
      log.warn("AUTH", `${provider} | all ${connections.length} accounts locked for ${model || "all"} (${formatRetryAfter(earliest)}) | lastError=${earliestConn?.lastError?.slice(0, 50)}`);
      return {
        allRateLimited: true,
        retryAfter: Date.parse(earliest),
        retryAfterHuman: formatRetryAfter(earliest),
        lastError: earliestConn?.lastError ?? undefined,
        lastErrorCode: earliestConn?.errorCode ?? undefined
      };
    }
    log.warn("AUTH", `${provider} | all ${connections.length} accounts unavailable`);
    return null;
  }

  const providerOverride: ProviderStrategy = settings.providerStrategies[providerId] || {};
  const strategy: string = providerOverride.fallbackStrategy || settings.fallbackStrategy || "fill-first";

  let connection: AuthConnection | undefined;
  if (preferredConnectionId) {
    connection = availableConnections.find((candidate) => candidate.id === preferredConnectionId);
    if (connection) {
      log.info("AUTH", `${provider} | pinned to ${connection.id?.slice(0, 8)} (${connection.name || connection.email || "unnamed"})`);
    }
  }
  if (!connection) {
    connection = strategy === "round-robin"
      ? await pickRoundRobin(providerId, availableConnections, providerOverride.stickyRoundRobinLimit || settings.stickyRoundRobinLimit || 3)
      : availableConnections[0];
  }

  const resolvedProxy = await resolveConnectionProxyConfig(connection.providerSpecificData || {}) as ResolvedProxyConfig;

  return {
    authType: connection.authType,
    apiKey: connection.apiKey,
    accessToken: connection.accessToken,
    refreshToken: connection.refreshToken,
    idToken: connection.idToken,
    expiresAt: connection.expiresAt,
    expiresIn: connection.expiresIn,
    lastRefreshAt: connection.lastRefreshAt,
    projectId: connection.projectId,
    connectionName: connection.displayName || connection.name || connection.email || connection.id,
    copilotToken: typeof connection.providerSpecificData?.copilotToken === "string" ? connection.providerSpecificData.copilotToken : undefined,
    providerSpecificData: {
      ...(connection.providerSpecificData || {}),
      connectionProxyEnabled: resolvedProxy.connectionProxyEnabled,
      connectionProxyUrl: resolvedProxy.connectionProxyUrl,
      connectionNoProxy: resolvedProxy.connectionNoProxy,
      connectionProxyPoolId: resolvedProxy.proxyPoolId || null,
      vercelRelayUrl: resolvedProxy.vercelRelayUrl || "",
    },
    connectionId: connection.id,
    testStatus: connection.testStatus,
    lastError: connection.lastError,
    _connection: connection
  };
}

interface MarkUnavailableResult {
  shouldFallback: boolean;
  cooldownMs: number;
}

/**
 * Mark an account's model availability without changing connection health.
 *
 * `judged` is the caller's one judge verdict for this failure (see
 * `judgeUpstreamError`): when present it drives the decision through
 * `checkFallbackError`'s kind map; null keeps every regex/status rule as-is.
 */
export async function markAccountUnavailable(
  connectionId: string,
  status: number,
  errorText: string,
  provider: string | null = null,
  model: string | null = null,
  resetsAtMs: number | null = null,
  judged: ErrorJudgement | null = null
): Promise<MarkUnavailableResult> {
  if (!connectionId || connectionId === "noauth") return { shouldFallback: false, cooldownMs: 0 };
  // A malformed request fails identically on every account. Rotating would burn
  // one upstream call per account and hide the real 400 behind "all accounts
  // unavailable", so the error goes straight back to the caller.
  if (isClientRequestError(status, errorText, judged, provider)) {
    log.warn("AUTH", `client error ${status} — not rotating accounts for ${provider ?? "unknown"}`);
    return { shouldFallback: false, cooldownMs: 0 };
  }
  const connections = await getProviderConnections({ provider: provider ?? undefined }) as AuthConnection[];
  const conn = connections.find((connection) => connection.id === connectionId);
  const backoffLevel: number = conn?.backoffLevel || 0;

  const githubResetAtMs: number | null = githubMonthlyResetMs(status, errorText, provider!, judged);

  let shouldFallback: boolean, cooldownMs: number, newBackoffLevel: number;
  if (githubResetAtMs) {
    shouldFallback = true;
    cooldownMs = githubResetAtMs - Date.now();
    newBackoffLevel = 0;
  } else if (resetsAtMs && resetsAtMs > Date.now()) {
    shouldFallback = true;
    cooldownMs = Math.min(resetsAtMs - Date.now(), MAX_RATE_LIMIT_COOLDOWN_MS);
    newBackoffLevel = 0;
  } else {
    ({ shouldFallback, cooldownMs = 0, newBackoffLevel = 0 } = checkFallbackError(status, errorText, backoffLevel, judged, provider));
  }
  if (!shouldFallback) return { shouldFallback: false, cooldownMs: 0 };

  const lastError: string = typeof errorText === "string" ? errorText.replace(/[\r\n\t]+/g, " ").slice(0, 300) : "Provider error";
  const reason = status === 402 ? "billing"
    : status === 429 ? "rate_limit"
    : status === 404 ? "model"
    : status === 502 || status === 503 ? "transient"
    : "quota";
  const until = new Date(Date.now() + Math.max(cooldownMs, 0)).toISOString();
  const modelId = githubResetAtMs ? "__all" : (model || "__all");

  await setModelAvailability({
    connectionId,
    modelId,
    status: "cooldown",
    reason,
    errorCode: status || null,
    lastError,
    until,
  });

  await updateProviderConnection(connectionId, {
    // A fallback failure is scoped to this model and cooldown, so it never
    // touches testStatus: that column is the connection test's result and the
    // test route is its only writer. The legacy repair that used to live here
    // is gone; migration 008 normalized the rows it was patching at runtime.
    lastError,
    errorCode: status,
    lastErrorAt: new Date().toISOString(),
    backoffLevel: newBackoffLevel ?? backoffLevel
  });

  // Only upstream-side failures say the MODEL is sick; a 429/401 is one account's quota or key.
  if (provider && model && !githubResetAtMs && (status >= 500 || status === 408) && !/first-chunk timeout/i.test(errorText || "")) await noteBenchFailure(provider, model, status);

  const connName: string = conn?.displayName || conn?.name || conn?.email || connectionId.slice(0, 8);
  log.warn("AUTH", `${connName} locked ${modelId} for ${Math.round(cooldownMs / 1000)}s [${status}]`);

  if (provider && status && lastError) {
    console.error(`❌ ${provider} [${status}]: ${lastError}`);
  }

  // Silent for the whole first-byte budget is the model's doing: another account
  // of it would wait the same budget again, so hand the failure to the combo.
  return { shouldFallback: !/first-chunk timeout/i.test(errorText || ""), cooldownMs };
}

/**
 * Clear account error status on successful request.
 */
export async function clearAccountError(connectionId: string, currentConnection: CredentialsResult | Record<string, unknown>, model: string | null = null): Promise<void> {
  if (!connectionId || connectionId === "noauth") return;
  const conn = (currentConnection._connection || currentConnection) as Record<string, unknown>;
  await clearModelAvailability(connectionId, model);
  if (model && typeof conn.provider === "string") noteBenchSuccess(conn.provider, model);

  // A request that succeeded is proof the penalty no longer applies, so clear
  // it. This used to run only for the legacy `unavailable` status, which meant
  // an ordinary connection kept its backoffLevel forever once it earned one.
  // testStatus is deliberately absent: the test route owns that column.
  const hasPenalty = Boolean(conn.lastError) || Boolean(conn.errorCode) || Number(conn.backoffLevel) > 0;
  if (!hasPenalty) return;

  await updateProviderConnection(connectionId, {
    lastError: null,
    errorCode: null,
    lastErrorAt: null,
    backoffLevel: 0,
  });
}

/**
 * Reads the API key from wherever a client protocol puts it.
 *
 * Four spellings because the gateway speaks four dialects: OpenAI sends a
 * bearer token, Anthropic `x-api-key`, Gemini `x-goog-api-key`, and Gemini's
 * REST clients a `?key=` query parameter. Shared by `gatewayRoute` and the
 * handlers so both gates read the same key.
 */
export function extractApiKey(request: Request): string | null {
  const authHeader: string | null = request.headers.get("authorization");
  if (authHeader?.toLowerCase().startsWith("bearer ")) return authHeader.slice(7).trim() || null;
  const apiKeyHeader: string | null = request.headers.get("x-api-key");
  if (apiKeyHeader) return apiKeyHeader;
  const googleApiKeyHeader: string | null = request.headers.get("x-goog-api-key");
  if (googleApiKeyHeader) return googleApiKeyHeader;
  try {
    return new URL(request.url).searchParams.get("key");
  } catch {
    return null;
  }
}

/**
 * Validate API key (optional - for local use can skip)
 */
export async function isValidApiKey(apiKey: string): Promise<boolean> {
  if (!apiKey) return false;
  return await validateApiKey(apiKey);
}
