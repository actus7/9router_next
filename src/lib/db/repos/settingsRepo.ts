import { getAdapter } from "../driver";
import { currentTenantId } from "../tenant";
import { parseJson, stringifyJson } from "../helpers/jsonCol";

const DEFAULT_HEADROOM_URL: string = process.env.HEADROOM_URL || "http://localhost:8787";

interface Settings {
  tunnelEnabled: boolean;
  tunnelUrl: string;
  tunnelProvider: string;
  tailscaleEnabled: boolean;
  tailscaleUrl: string;
  stickyRoundRobinLimit: number;
  providerStrategies: Record<string, unknown>;
  quotaVisibility: Record<string, unknown>;
  comboStrategy: string;
  comboStickyRoundRobinLimit: number;
  comboStrategies: Record<string, unknown>;
  capacityAdapter: Record<string, { enabled: boolean; roundRobin: boolean; models: string[] }>;
  requireApiKey: boolean;
  /**
   * Login is no longer a setting. Identity comes from Neon Auth and every row
   * is owned by an account, so there is no "no login" mode left to configure —
   * see docs/NEON-MIGRATION.md. Serving the dashboard on a given host is a
   * deployment concern now: `DASHBOARD_ALLOWED_HOSTS`.
   */
  enableObservability: boolean;
  observabilityMaxRecords: number;
  observabilityBatchSize: number;
  observabilityFlushIntervalMs: number;
  observabilityMaxJsonSize: number;
  outboundProxyEnabled: boolean;
  outboundProxyUrl: string;
  outboundNoProxy: string;
  rtkEnabled: boolean;
  headroomEnabled: boolean;
  headroomUrl: string;
  headroomCompressUserMessages: boolean;
  cavemanEnabled: boolean;
  cavemanLevel: string;
  ponytailEnabled: boolean;
  ponytailLevel: string;
  neutralityEnabled: boolean;
  neutralityLevel: string;
  synapseEnabled: boolean;
  synapseLevel: string;
  metaBreakEnabled: boolean;
  pxpipeEnabled: boolean;
  pxpipeAutoInstall: boolean;
  pxpipeMinChars: number;
  pxpipeTimeoutMs: number;
  /**
   * Answer through the credential-free default provider when the requested one
   * has no usable account left, instead of failing the request. On by default
   * so a fresh install works, and an off switch because it does send the
   * prompt to a provider the operator did not configure.
   */
  freeFallbackEnabled: boolean;
  /**
   * Who makes the platform's small decisions (smart-routing tier, whether a
   * turn is worth remembering, …): the built-in heuristics, or Jev through the
   * account's Vercel AI Gateway connection. Each Jev feature has its own flag,
   * and every one of them falls back to the heuristic when Jev is unreachable.
   */
  decisionEngine: "heuristic" | "jev";
  jevSmartRouting: boolean;
  jevMemoryReview: boolean;
  jevPluginSelection: boolean;
  jevWriteRisk: boolean;
  jevErrorClassification: boolean;
  jevGuardrails: boolean;
  jevSkillScan: boolean;
  jevLoopControl: boolean;
  jevDelegateModel: boolean;
  jevRerank: boolean;
  jevInventory: boolean;
  jevSuggestRouting: boolean;
  jevUsageTaxonomy: boolean;
  /**
   * With no Jev key (or Jev failing), ask the keyless System One services
   * (OpenCode's free Jev, then HAL-X THX-01, then AI SENSE clef). Off by default: the decision's state —
   * often the user's prompt — goes to a third party with no account.
   */
  systemOneFreeFallback: boolean;
  /**
   * Scan untrusted content arriving through the public API too. Off by default
   * because it adds a (small) check to every public API request's latency.
   */
  guardrailsPublicApi: boolean;
  jevSynapse: boolean;
  synapseLearningEnabled: boolean;
  [key: string]: unknown;
}

const DEFAULT_SETTINGS: Settings = {
  tunnelEnabled: false,
  tunnelUrl: "",
  tunnelProvider: "cloudflare",
  tailscaleEnabled: false,
  tailscaleUrl: "",
  stickyRoundRobinLimit: 3,
  providerStrategies: {},
  quotaVisibility: {},
  comboStrategy: "fallback",
  comboStickyRoundRobinLimit: 1,
  comboStrategies: {},
  capacityAdapter: {
    vision: { enabled: true, roundRobin: false, models: [] },
    pdf: { enabled: false, roundRobin: false, models: [] },
    audioInput: { enabled: true, roundRobin: false, models: [] },
    videoInput: { enabled: false, roundRobin: false, models: [] },
  },
  requireApiKey: true,
  // Ligada: a aba "Detalhes" só existe por causa dela, e desligada por padrão
  // ela ficava vazia numa conta nova sem que nada na tela dissesse por quê.
  enableObservability: true,
  observabilityMaxRecords: 1000,
  observabilityBatchSize: 20,
  observabilityFlushIntervalMs: 5000,
  observabilityMaxJsonSize: 5,
  outboundProxyEnabled: false,
  outboundProxyUrl: "",
  outboundNoProxy: "",
  rtkEnabled: true,
  headroomEnabled: false,
  headroomUrl: DEFAULT_HEADROOM_URL,
  headroomCompressUserMessages: false,
  cavemanEnabled: false,
  cavemanLevel: "full",
  ponytailEnabled: false,
  ponytailLevel: "full",
  neutralityEnabled: false,
  neutralityLevel: "full",
  synapseEnabled: false,
  synapseLevel: "lite",
  metaBreakEnabled: false,
  pxpipeEnabled: false,
  pxpipeAutoInstall: true,
  pxpipeMinChars: 25000,
  pxpipeTimeoutMs: 15000,
  freeFallbackEnabled: true,
  decisionEngine: "heuristic",
  jevSmartRouting: true,
  jevMemoryReview: true,
  // With the decision engine on Jev, every decision uses it (operator decision
  // 2026-09-28); the per-use switches only exist to turn one off.
  jevPluginSelection: true,
  jevWriteRisk: true,
  jevErrorClassification: true,
  jevGuardrails: true,
  jevSkillScan: true,
  jevLoopControl: true,
  jevDelegateModel: true,
  jevRerank: true,
  jevInventory: true,
  jevSuggestRouting: true,
  jevUsageTaxonomy: true,
  // Off by default: it sends decision state to keyless third parties.
  systemOneFreeFallback: false,
  // Off by default: it adds latency to every public API request.
  guardrailsPublicApi: false,
  jevSynapse: true,
  // Off by default: it stores this account's short questions and answers.
  synapseLearningEnabled: false,
};

async function readRaw(): Promise<Record<string, unknown>> {
  const db = await getAdapter();
  const row = (await db.get(`SELECT data FROM settings WHERE userId = ?`, [currentTenantId()])) as { data: string } | undefined;
  return row ? (parseJson(row.data, {}) as Record<string, unknown>) : {};
}

// Merge raw settings with defaults; backward-compat for missing keys
function mergeWithDefaults(raw: Record<string, unknown>): Settings {
  raw = normalizeMetaBreakSettings(raw);
  const merged: Settings = { ...DEFAULT_SETTINGS, ...(raw || {}) } as Settings;
  for (const [key, defVal] of Object.entries(DEFAULT_SETTINGS)) {
    if ((merged as Record<string, unknown>)[key] === undefined) {
      if (
        key === "outboundProxyEnabled" &&
        typeof merged.outboundProxyUrl === "string" &&
        merged.outboundProxyUrl.trim()
      ) {
        (merged as Record<string, unknown>)[key] = true;
      } else {
        (merged as Record<string, unknown>)[key] = defVal;
      }
    }
  }
  return merged;
}

// ponytail: per-process memo with a short TTL. A gateway request read settings
// ~5 times before dispatch, one Neon round trip each. Writes through this repo
// (and the backup import) invalidate; another instance's write is seen within
// SETTINGS_TTL_MS (15s: sparse traffic used to miss a 2s window every request). Per-request scoping instead if that window ever matters.
const SETTINGS_TTL_MS = 15_000;
const settingsMemo = new Map<string, { at: number; value: Promise<Settings> }>();

export function invalidateSettingsCache(userId: string = currentTenantId()): void {
  settingsMemo.delete(userId);
}

export async function getSettings(): Promise<Settings> {
  const userId = currentTenantId();
  const hit = settingsMemo.get(userId);
  if (hit && Date.now() - hit.at < SETTINGS_TTL_MS) return structuredClone(await hit.value);
  const value = readRaw().then(mergeWithDefaults);
  settingsMemo.set(userId, { at: Date.now(), value });
  value.catch(() => settingsMemo.delete(userId));
  return structuredClone(await value);
}

// Atomic read-merge-write inside transaction (prevents losing concurrent updates)
export async function updateSettings(updates: Record<string, unknown>): Promise<Settings> {
  const db = await getAdapter();
  const userId = currentTenantId();
  let next: Settings;
  invalidateSettingsCache(userId);
  await db.transaction(async () => {
    const row = (await db.get(`SELECT data FROM settings WHERE userId = ?`, [userId])) as { data: string } | undefined;
    const current: Record<string, unknown> = row ? (parseJson(row.data, {}) as Record<string, unknown>) : {};
    next = { ...normalizeMetaBreakSettings(current), ...normalizeMetaBreakSettings(updates) } as Settings;
    await db.run(
      `INSERT INTO settings(userId, data) VALUES(?, ?) ON CONFLICT(userId) DO UPDATE SET data = excluded.data`,
      [userId, stringifyJson(next)],
    );
  });
  invalidateSettingsCache(userId);
  return mergeWithDefaults(next!);
}

export async function exportSettings(): Promise<Record<string, unknown>> {
  return normalizeMetaBreakSettings(await readRaw());
}

// Read legacy toggles without retaining the retired user-editable prompt.
function normalizeMetaBreakSettings(raw: Record<string, unknown>): Record<string, unknown> {
  const { jailbreakEnabled, jailbreakPrompt: _legacyPrompt, metaBreakPrompt: _prompt, ...settings } = raw;
  if (typeof settings.metaBreakEnabled !== "boolean" && typeof jailbreakEnabled === "boolean") {
    settings.metaBreakEnabled = jailbreakEnabled;
  }
  if ("metaBreakEnabled" in settings) settings.metaBreakEnabled = settings.metaBreakEnabled === true;
  return settings;
}
