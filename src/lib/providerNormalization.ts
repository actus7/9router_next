import { AI_PROVIDERS, resolveProviderId } from "../shared/constants/providers";

interface ProviderEntry {
  id: string;
  name?: string;
  [key: string]: unknown;
}

/**
 * Detect xAI Grok models by id pattern (grok-*, Grok_*, etc).
 */

export function normalizeProviderId(provider: string): string {
  if (typeof provider !== "string") return provider;

  const trimmed: string = provider.trim();
  if ((AI_PROVIDERS as Record<string, ProviderEntry>)[trimmed]) return trimmed;

  // Provider forms use the public routing alias (for example `naga`), while
  // persisted connections must use the registry ID (`naga-ac`). Resolve that
  // alias before applying the legacy slug/name fallbacks.
  const aliasId = resolveProviderId(trimmed);
  if ((AI_PROVIDERS as Record<string, ProviderEntry>)[aliasId]) return aliasId;

  // Display names are accepted only when unique. Some providers intentionally
  // share a name (such as two GitHub Copilot integrations), so silently
  // choosing the first entry would persist credentials for the wrong service.
  const nameMatches = Object.values(AI_PROVIDERS as Record<string, ProviderEntry>).filter(
    (entry: ProviderEntry) => entry.name?.toLowerCase() === trimmed.toLowerCase()
  );
  return nameMatches.length === 1 ? nameMatches[0].id : trimmed;
}

/**
 * Drops credentials that live inside providerSpecificData before a connection
 * leaves the API. The OpenDesign control key reads quota on another host; like
 * the apiKey it must never be sent back to a browser. Non-mutating.
 */
export function withoutControlSecrets<T extends object>(connection: T): T {
  const psd = (connection as { providerSpecificData?: unknown }).providerSpecificData;
  if (!psd || typeof psd !== "object" || !("opendesignControlKey" in psd)) return connection;
  const { opendesignControlKey: _controlKey, ...rest } = psd as Record<string, unknown>;
  return { ...connection, providerSpecificData: rest } as T;
}

/**
 * The OpenDesign control key is optional and never sent back to the browser, so
 * a form that leaves it blank must not write "" over the stored key (the PUT
 * merge is a shallow spread, so an empty string would replace it). Blank or
 * whitespace-only drops the field; otherwise the trimmed key is kept.
 */
export function stripBlankControlKey(
  providerSpecificData: Record<string, unknown> | null | undefined
): Record<string, unknown> | null {
  if (!providerSpecificData || typeof providerSpecificData !== "object") return null;
  const { opendesignControlKey, ...rest } = providerSpecificData;
  if (!("opendesignControlKey" in providerSpecificData)) return { ...rest };
  const trimmed = typeof opendesignControlKey === "string" ? opendesignControlKey.trim() : "";
  return trimmed ? { ...rest, opendesignControlKey: trimmed } : { ...rest };
}

export function normalizeProviderSpecificData(
  _provider: string,
  _body: Record<string, unknown> = {},
  providerSpecificData: Record<string, unknown> | null = null
): Record<string, unknown> | null {
  const next: Record<string, unknown> = stripBlankControlKey(providerSpecificData) ?? {};

  return Object.keys(next).length > 0 ? next : null;
}
