import { PROVIDERS, PROVIDER_OAUTH } from "../../config/providers";
import { OAUTH_ENDPOINTS, GITHUB_COPILOT, buildKimiHeaders } from "../../config/appConstants";
import { proxyAwareFetch } from "../../utils/proxyFetch";
import { judgeUpstreamError } from "../accountFallback";
import { dedupRefresh } from "./dedup";
import { buildExternalIdpRefreshParams, getXaiRefreshService, fetchKiroProfileArn } from "../../host/oauth";
import { buildKiroIdentityHeaders } from "../../shared/kiroIdentity";
import type { Credentials, RefreshResult, Logger, ProviderSpecificData, OAuthProviderConfig, ProviderConfig, RefreshProfile } from "../types";

let _xaiServiceSingleton: { refreshAccessToken(token: string): Promise<Record<string, unknown>> } | null = null;
export async function refreshXaiToken(refreshToken: string, log?: Logger): Promise<RefreshResult | null> {
  if (!refreshToken) return null;
  return dedupRefresh<RefreshResult | null>("xai", refreshToken, async () => {
    try {
      if (!_xaiServiceSingleton) {
        _xaiServiceSingleton = await getXaiRefreshService();
      }
      const tokens = await _xaiServiceSingleton!.refreshAccessToken(refreshToken);
      return {
        accessToken: tokens.access_token as string,
        refreshToken: (tokens.refresh_token as string) || refreshToken,
        expiresIn: tokens.expires_in as number,
        idToken: tokens.id_token as string,
      };
    } catch (e: unknown) {
      log?.warn?.("TOKEN_REFRESH", `xai refresh failed: ${e instanceof Error ? e?.message : String(e)}`);
      const msg = e instanceof Error ? e.message : "";
      if (msg.includes("invalid_grant") || msg.includes("invalid_request")) {
        return { error: "invalid_grant" };
      }
      return null;
    }
  }, log);
}

// Per-provider refresh variants for the generic path. Keys not listed fall back
// to the default form-encoded OAuth2 refresh with client_id + client_secret.
const REFRESH_PROFILES: Record<string, RefreshProfile> = {
  claude: {
    bodyFormat: "json",
    includeClientSecret: false,
    url: () => OAUTH_ENDPOINTS.anthropic.token as string,
    dedupKey: "claude",
  },
  iflow: {
    url: () => OAUTH_ENDPOINTS.iflow.token as string,
    dedupKey: "iflow",
    extraHeaders: (creds: Credentials, cfg: Record<string, unknown>) => ({
      Authorization: `Basic ${btoa(`${cfg.clientId}:${cfg.clientSecret}`)}`,
    }),
  },
  github: {
    url: () => OAUTH_ENDPOINTS.github.token as string,
    dedupKey: "github",
    includeClientSecret: (cfg: Record<string, unknown>) => !!cfg?.clientSecret,
  },
  kimi: {
    dedupKey: "kimi",
    extraHeaders: (creds: Credentials) => buildKimiHeaders(creds?.providerSpecificData?.deviceId as string),
  },
};

function resolveRefreshUrl(provider: string, config: ProviderConfig | undefined, profile: RefreshProfile): string | null {
  if (profile?.url) {
    try { return profile.url(); } catch { /* fall through */ }
  }
  const oauthCfg = PROVIDER_OAUTH[provider] as OAuthProviderConfig | undefined;
  return (config?.refreshUrl as string) || oauthCfg?.tokenUrl || null;
}

function buildRefreshBody(profile: RefreshProfile, config: ProviderConfig, refreshToken: string): { format: string; body: string | URLSearchParams } {
  const fmt = profile?.bodyFormat === "json" ? "json" : "form";
  const includeSecret = profile?.includeClientSecret === undefined
    ? true
    : typeof profile.includeClientSecret === "function"
      ? profile.includeClientSecret(config)
      : profile.includeClientSecret;
  const payload: Record<string, string> = {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: config.clientId as string,
  };
  if (includeSecret && config.clientSecret) payload.client_secret = config.clientSecret as string;
  if (fmt === "json") return { format: "json", body: JSON.stringify(payload) };
  return { format: "form", body: new URLSearchParams(payload) };
}

export async function refreshAccessToken(provider: string, refreshToken: string, credentials: Credentials, log?: Logger): Promise<RefreshResult | null> {
  const config = PROVIDERS[provider] as ProviderConfig | undefined;
  const profile = REFRESH_PROFILES[provider] || {};
  const url = resolveRefreshUrl(provider, config, profile);

  if (!config || !url) {
    log?.warn?.("TOKEN_REFRESH", `No refresh URL configured for provider: ${provider}`);
    return null;
  }

  if (!refreshToken) {
    log?.warn?.("TOKEN_REFRESH", `No refresh token available for provider: ${provider}`);
    return null;
  }

  const dedupKey = profile.dedupKey || provider;

  return dedupRefresh<RefreshResult | null>(dedupKey, refreshToken, async () => {
  try {
    const { format: bodyFormat, body } = buildRefreshBody(profile, config, refreshToken);
    const headers: Record<string, string> = {
      "Content-Type": bodyFormat === "json" ? "application/json" : "application/x-www-form-urlencoded",
      Accept: "application/json",
      ...(profile.extraHeaders ? (profile.extraHeaders(credentials, config) || {}) : {}),
    };
    const response = await fetch(url, { method: "POST", headers, body });

    if (!response.ok) {
      const errorText = await response.text();
      log?.error?.("TOKEN_REFRESH", `Failed to refresh token for ${provider}`, {
        status: response.status,
        error: errorText,
      });
      return null;
    }

    const tokens = (await response.json()) as Record<string, unknown>;

    log?.info?.("TOKEN_REFRESH", `Successfully refreshed token for ${provider}`, {
      hasNewAccessToken: !!tokens.access_token,
      hasNewRefreshToken: !!tokens.refresh_token,
      expiresIn: tokens.expires_in,
    });

    return {
      accessToken: tokens.access_token as string,
      refreshToken: (tokens.refresh_token as string) || refreshToken,
      expiresIn: tokens.expires_in as number,
      ...(profile.parse ? (profile.parse(tokens) || {}) : {}),
    };
  } catch (error: unknown) {
    log?.error?.("TOKEN_REFRESH", `Error refreshing token for ${provider}`, {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
  }, log);
}

// CLIProxyAPI DeviceFlowClient.RefreshToken: form body (no client_secret) + X-Msh-* headers
// Delegate to refreshAccessToken("kimi", ...) — profile carries the X-Msh headers.
export async function refreshKimiToken(refreshToken: string, credentials: Credentials, log?: Logger): Promise<RefreshResult | null> {
  return refreshAccessToken("kimi", refreshToken, credentials, log);
}

// Claude OAuth: JSON body, client_id only. Delegate to refreshAccessToken("claude", ...).
export async function refreshClaudeOAuthToken(refreshToken: string, log?: Logger): Promise<RefreshResult | null> {
  return refreshAccessToken("claude", refreshToken, {}, log);
}

let _warnedMissingGoogleClient = false;

export async function refreshGoogleToken(refreshToken: string, clientId: string, clientSecret: string, log?: Logger): Promise<RefreshResult | null> {
  if (!refreshToken) return null;
  // Without a client Google can only answer `invalid_request`, so don't ask:
  // the stored refresh token stays intact and the next tick after the
  // credentials are configured refreshes it with no reconnect.
  if (!clientId || !clientSecret) {
    if (!_warnedMissingGoogleClient) {
      _warnedMissingGoogleClient = true;
      log?.error?.("TOKEN_REFRESH", "Google OAuth client not configured; skipping refresh. Set ANTIGRAVITY_OAUTH_CLIENT_ID/SECRET (antigravity) or GOOGLE_OAUTH_CLIENT_ID/SECRET (gemini-cli) and restart — stored tokens refresh on their own afterwards.");
    }
    return null;
  }
  return dedupRefresh<RefreshResult | null>(`google:${clientId}`, refreshToken, async () => {
  try {
    const response = await fetch(OAUTH_ENDPOINTS.google.token as string, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: clientId,
        client_secret: clientSecret,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      log?.error?.("TOKEN_REFRESH", "Failed to refresh Google token", { status: response.status, error: errorText });
      return null;
    }

    const tokens = (await response.json()) as Record<string, unknown>;
    log?.info?.("TOKEN_REFRESH", "Successfully refreshed Google token", { hasNewAccessToken: !!tokens.access_token, expiresIn: tokens.expires_in });
    return { accessToken: tokens.access_token as string, refreshToken: (tokens.refresh_token as string) || refreshToken, expiresIn: tokens.expires_in as number };
  } catch (error: unknown) {
    log?.error?.("TOKEN_REFRESH", `Network error refreshing Google token: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
  }, log);
}

function classifyOAuthRefreshError(errorText = "", status = 0): { status: number; code: string; description: string; permanent: boolean } {
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = errorText ? JSON.parse(errorText) as Record<string, unknown> : null;
  } catch {
    parsed = null;
  }

  const errorObj = parsed?.error as Record<string, unknown> | string | undefined;
  const code = String((typeof errorObj === "object" ? errorObj?.code : errorObj) || parsed?.error_code || "");
  const description = String(parsed?.error_description || parsed?.message || errorText || "");
  const combined = `${code} ${description}`.toLowerCase();
  const permanent = [
    "refresh_token_expired",
    "refresh_token_reused",
    "refresh_token_invalidated",
    "invalid_grant",
  ].some((marker) => combined.includes(marker));

  return { status, code, description, permanent };
}

/**
 * Jev-first wrapper over `classifyOAuthRefreshError` for async callers.
 *
 * A judge verdict overrides the keywords: `auth_expired`/`permanent` mean the
 * refresh token is dead (re-auth), `rate_limit`/`transient` mean retry later.
 * No verdict keeps the keyword result exactly as before.
 */
export async function classifyOAuthRefreshErrorJudged(
  errorText = "",
  status = 0,
  provider = "codex",
): Promise<{ status: number; code: string; description: string; permanent: boolean }> {
  const base = classifyOAuthRefreshError(errorText, status);
  const judged = await judgeUpstreamError({ status, errorText, provider });
  if (!judged) return base;
  if (judged.kind === "auth_expired" || judged.kind === "permanent") return { ...base, permanent: true };
  if (judged.kind === "rate_limit" || judged.kind === "transient") return { ...base, permanent: false };
  return base;
}

export async function refreshCodexToken(refreshToken: string, log?: Logger): Promise<RefreshResult | null> {
  if (!refreshToken) return null;
  return dedupRefresh<RefreshResult | null>("codex", refreshToken, async () => {
    try {
      const response = await fetch(OAUTH_ENDPOINTS.openai.token as string, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          client_id: (PROVIDERS.codex as ProviderConfig).clientId,
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        const failure = await classifyOAuthRefreshErrorJudged(errorText, response.status, "codex");
        if (failure.permanent) {
          log?.error?.("TOKEN_REFRESH", "Codex refresh token already used or invalid. Re-auth required.", {
            status: response.status,
            code: failure.code,
          });
          return { error: "unrecoverable_refresh_error", code: failure.code };
        }

        log?.error?.("TOKEN_REFRESH", "Failed to refresh Codex token", {
          status: response.status,
          error: errorText,
          code: failure.code,
          permanent: failure.permanent,
        });
        return null;
      }

      const tokens = (await response.json()) as Record<string, unknown>;

      log?.info?.("TOKEN_REFRESH", "Successfully refreshed Codex token", {
        hasNewAccessToken: !!tokens.access_token,
        hasNewRefreshToken: !!tokens.refresh_token,
        hasIdToken: !!tokens.id_token,
        expiresIn: tokens.expires_in,
      });

      return {
        accessToken: tokens.access_token as string,
        refreshToken: (tokens.refresh_token as string) || refreshToken,
        idToken: tokens.id_token as string,
        expiresIn: tokens.expires_in as number,
      };
    } catch (error: unknown) {
      log?.error?.("TOKEN_REFRESH", `Network error refreshing Codex token: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }, log);
}

async function resolveKiroProfileArnPatch(providerSpecificData: ProviderSpecificData | undefined, accessToken: string, refreshedArn?: string): Promise<Partial<RefreshResult>> {
  if (providerSpecificData?.profileArn) return {};
  let profileArn = refreshedArn?.trim?.() || null;
  if (!profileArn) {
    profileArn = await fetchKiroProfileArn(accessToken);
  }
  return profileArn ? { providerSpecificData: { profileArn } as ProviderSpecificData } : {};
}

/** Kiro external_idp refresh: buildExternalIdpRefreshParams → proxyAwareFetch. */
async function refreshKiroExternalIdp(
  refreshToken: string,
  providerSpecificData: ProviderSpecificData,
  log?: Logger,
  proxyOptions: null = null,
): Promise<RefreshResult | null> {
  let refreshRequest;
  try {
    refreshRequest = buildExternalIdpRefreshParams(refreshToken, providerSpecificData);
  } catch (error: unknown) {
    log?.warn?.("TOKEN_REFRESH", `Invalid Kiro external_idp refresh config: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }

  const response = (await proxyAwareFetch(refreshRequest.tokenEndpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: refreshRequest.body,
  }, proxyOptions)) as Response;

  if (!response.ok) {
    const errorText = await response.text();
    log?.error?.("TOKEN_REFRESH", "Failed to refresh Kiro external_idp token", {
      status: response.status,
      error: errorText,
    });
    return null;
  }

  const tokens = (await response.json()) as Record<string, unknown>;

  log?.info?.("TOKEN_REFRESH", "Successfully refreshed Kiro external_idp token", {
    hasNewAccessToken: !!tokens.access_token,
    hasNewRefreshToken: !!tokens.refresh_token,
    expiresIn: tokens.expires_in,
  });

  return {
    accessToken: tokens.access_token as string,
    refreshToken: (tokens.refresh_token as string) || refreshToken,
    expiresIn: tokens.expires_in as number,
    providerSpecificData: refreshRequest.providerSpecificData,
  };
}

/** Kiro AWS (IDC/SSO) refresh: clientId+clientSecret → OIDC token endpoint. */
async function refreshKiroAws(
  refreshToken: string,
  clientId: string,
  clientSecret: string,
  authMethod: string,
  region: string,
  providerSpecificData: ProviderSpecificData | undefined,
  log?: Logger,
  proxyOptions: null = null,
): Promise<RefreshResult | null> {
  const isIDC = authMethod === "idc";
  const endpoint = isIDC && region
    ? `https://oidc.${region}.amazonaws.com/token`
    : "https://oidc.us-east-1.amazonaws.com/token";

  const response = (await proxyAwareFetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      clientId: clientId,
      clientSecret: clientSecret,
      refreshToken: refreshToken,
      grantType: "refresh_token",
    }),
  }, proxyOptions)) as Response;

  if (!response.ok) {
    const errorText = await response.text();
    log?.error?.("TOKEN_REFRESH", "Failed to refresh Kiro AWS token", {
      status: response.status,
      error: errorText,
    });
    return null;
  }

  const tokens = (await response.json()) as Record<string, unknown>;

  log?.info?.("TOKEN_REFRESH", "Successfully refreshed Kiro AWS token", {
    hasNewAccessToken: !!tokens.accessToken,
    expiresIn: tokens.expiresIn,
  });

  return {
    accessToken: tokens.accessToken as string,
    refreshToken: (tokens.refreshToken as string) || refreshToken,
    expiresIn: tokens.expiresIn as number,
    ...(await resolveKiroProfileArnPatch(providerSpecificData, tokens.accessToken as string, tokens.profileArn as string)),
  };
}

/** Kiro social (default) refresh: refreshToken → kiroCfg.tokenUrl. */
async function refreshKiroSocial(
  refreshToken: string,
  providerSpecificData: ProviderSpecificData | undefined,
  log?: Logger,
  proxyOptions: null = null,
): Promise<RefreshResult | null> {
  const kiroCfg = PROVIDERS.kiro as ProviderConfig | undefined;
  const response = (await proxyAwareFetch(kiroCfg?.tokenUrl as string, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...buildKiroIdentityHeaders({ refreshToken }, "runtime"),
    },
    body: JSON.stringify({
      refreshToken: refreshToken,
    }),
  }, proxyOptions)) as Response;

  if (!response.ok) {
    const errorText = await response.text();
    log?.error?.("TOKEN_REFRESH", "Failed to refresh Kiro social token", {
      status: response.status,
      error: errorText,
    });
    return null;
  }

  const tokens = (await response.json()) as Record<string, unknown>;

  log?.info?.("TOKEN_REFRESH", "Successfully refreshed Kiro social token", {
    hasNewAccessToken: !!tokens.accessToken,
    expiresIn: tokens.expiresIn,
  });

  return {
    accessToken: tokens.accessToken as string,
    refreshToken: (tokens.refreshToken as string) || refreshToken,
    expiresIn: tokens.expiresIn as number,
    ...(await resolveKiroProfileArnPatch(providerSpecificData, tokens.accessToken as string, tokens.profileArn as string)),
  };
}

export async function refreshKiroToken(refreshToken: string, providerSpecificData: ProviderSpecificData | undefined, log?: Logger, proxyOptions: null = null): Promise<RefreshResult | null> {
  if (!refreshToken) return null;
  return dedupRefresh<RefreshResult | null>("kiro", refreshToken, async () => {
  const authMethod = providerSpecificData?.authMethod as string;
  const clientId = providerSpecificData?.clientId as string;
  const clientSecret = providerSpecificData?.clientSecret as string;
  const region = providerSpecificData?.region as string;

  if (authMethod === "external_idp") {
    return refreshKiroExternalIdp(refreshToken, providerSpecificData!, log, proxyOptions);
  }

  if (clientId && clientSecret) {
    return refreshKiroAws(refreshToken, clientId, clientSecret, authMethod, region, providerSpecificData, log, proxyOptions);
  }

  return refreshKiroSocial(refreshToken, providerSpecificData, log, proxyOptions);
  }, log);
}

// iFlow: Basic Auth + client_id+client_secret in body. Delegate to refreshAccessToken("iflow", ...).
export async function refreshIflowToken(refreshToken: string, log?: Logger): Promise<RefreshResult | null> {
  return refreshAccessToken("iflow", refreshToken, {}, log);
}

// GitHub: optional client_secret. Delegate to refreshAccessToken("github", ...).
export async function refreshGitHubToken(refreshToken: string, log?: Logger): Promise<RefreshResult | null> {
  return refreshAccessToken("github", refreshToken, {}, log);
}

export async function refreshCopilotToken(githubAccessToken: string, log?: Logger): Promise<RefreshResult | null> {
  if (!githubAccessToken) return null;
  return dedupRefresh<RefreshResult | null>("copilot", githubAccessToken, async () => {
  try {
    const githubOauth = PROVIDER_OAUTH["github"] as OAuthProviderConfig | undefined;
    const response = await fetch(githubOauth?.copilotTokenUrl as string, {
      headers: {
        "Authorization": `token ${githubAccessToken}`,
        "User-Agent": GITHUB_COPILOT.USER_AGENT || "",
        "Editor-Version": `vscode/${GITHUB_COPILOT.VSCODE_VERSION || ""}`,
        "Editor-Plugin-Version": `copilot-chat/${GITHUB_COPILOT.COPILOT_CHAT_VERSION || ""}`,
        "Accept": "application/json",
        "x-github-api-version": GITHUB_COPILOT.API_VERSION || ""
      }
    });

    if (!response.ok) {
      const errorText = await response.text();
      log?.error?.("TOKEN_REFRESH", "Failed to refresh Copilot token", {
        status: response.status,
        error: errorText
      });
      return null;
    }

    const data = (await response.json()) as Record<string, unknown>;

    log?.info?.("TOKEN_REFRESH", "Successfully refreshed Copilot token", {
      hasToken: !!data.token,
      expiresAt: data.expires_at
    });

    return {
      token: data.token as string,
      expiresAt: data.expires_at as string
    };
  } catch (error: unknown) {
    log?.error?.("TOKEN_REFRESH", "Error refreshing Copilot token", {
      error: error instanceof Error ? error.message : String(error)
    });
    return null;
  }
  }, log);
}

export { refreshCodebuddyToken, refreshCodebuddyIntlToken, refreshZedToken } from "./specializedProviders";
