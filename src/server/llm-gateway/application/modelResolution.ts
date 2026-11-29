// Re-export from open-sse with localDb integration
import { getProviderNodes } from "@/lib/db/repos/nodesRepo";
import { getComboByName } from "@/lib/db/repos/combosRepo";
import { getModelAliases } from "@/lib/db/repos/aliasRepo";
import { getProviderConnections } from "@/lib/db/repos/connectionsRepo";
import { parseModel as parseModelCore, getModelInfoCore } from "@/server/llm-gateway/engine/services/model";
import REGISTRY from "@/server/llm-gateway/engine/providers/registry/index";
import { getDisabledModels } from "@/lib/disabledModelsDb";
import { getProviderAlias } from "@/shared/constants/providers";
import { errorResponse } from "@/server/llm-gateway/engine/utils/error";
import { HTTP_STATUS } from "@/server/llm-gateway/engine/config/runtimeConfig";
import * as log from "../utils/logger";

interface ParsedModel {
  provider?: string | null;
  providerAlias?: string;
  model: string;
  isAlias?: boolean;
}

interface ModelInfo {
  provider: string | null;
  model: string;
}

interface ProviderNode {
  id: string;
  prefix: string;
  type: string;
}

interface Combo {
  models: string[];
  [key: string]: unknown;
}

// Local provider alias overrides (HMR-friendly, applied on top of open-sse map)
const LOCAL_PROVIDER_ALIASES: Record<string, string> = {
  xmtp: "xiaomi-tokenplan",
  "xiaomi-tokenplan": "xiaomi-tokenplan",
};

const RESERVED_PROVIDER_PREFIXES: Set<string> = new Set(Object.keys(LOCAL_PROVIDER_ALIASES));
for (const entry of REGISTRY as Array<{ id: string; alias?: string; aliases?: string[] }>) {
  RESERVED_PROVIDER_PREFIXES.add(entry.id);
  if (entry.alias) RESERVED_PROVIDER_PREFIXES.add(entry.alias);
  for (const alias of entry.aliases || []) RESERVED_PROVIDER_PREFIXES.add(alias);
}

function parseModel(modelStr: string): ParsedModel {
  const parsed = parseModelCore(modelStr) as unknown as ParsedModel;
  if (parsed?.providerAlias && LOCAL_PROVIDER_ALIASES[parsed.providerAlias]) {
    return { ...parsed, provider: LOCAL_PROVIDER_ALIASES[parsed.providerAlias] };
  }
  return parsed;
}

/**
 * Resolve model alias from localDb
 */

const NODE_TYPE_PRECEDENCE: readonly string[] = ["openai-compatible", "anthropic-compatible", "custom-embedding"];

/**
 * Get full model info (parse or resolve)
 */
export async function getModelInfo(modelStr: string): Promise<ModelInfo> {
  const parsed: ParsedModel = parseModel(modelStr);

  if (!parsed.isAlias) {
    if (!RESERVED_PROVIDER_PREFIXES.has(parsed.providerAlias!)) {
      // One query for every node type instead of one per type; the order below
      // is the precedence the three sequential lookups used to give.
      const nodes = await getProviderNodes() as unknown as ProviderNode[];
      for (const type of NODE_TYPE_PRECEDENCE) {
        const matched: ProviderNode | undefined = nodes.find((node: ProviderNode) => node.type === type && node.prefix === parsed.providerAlias);
        if (matched) return { provider: matched.id, model: parsed.model };
      }
    }
    return {
      provider: parsed.provider ?? null,
      model: parsed.model
    };
  }

  const combo = await getComboByName(parsed.model) as unknown as Combo | null;
  if (combo) {
    return { provider: null, model: parsed.model };
  }

  const info = await getModelInfoCore(modelStr, getModelAliases as unknown as Parameters<typeof getModelInfoCore>[1]) as unknown as ModelInfo;
  return fallbackToClaudeOAuth(info);
}

/**
 * A bare `claude-*` id infers provider "anthropic" (API key). With no active
 * anthropic connection but an active Claude OAuth one, use "claude" instead of
 * failing "No active credentials for provider: anthropic" (decolua/9router
 * 29f3db1). Only the alias path reaches here: an explicit prefix is never moved.
 */
async function fallbackToClaudeOAuth(info: ModelInfo): Promise<ModelInfo> {
  if (info?.provider !== "anthropic") return info;
  const hasActive = async (provider: string) => (await getProviderConnections({ provider, isActive: true })).length > 0;
  if (await hasActive("anthropic")) return info;
  if (!(await hasActive("claude"))) return info;
  return { ...info, provider: "claude" };
}

/**
 * A disabled model is hidden from every listing, so routing honours that too:
 * an operator who switches a model off should not have it answer a direct call.
 * Reads both the provider alias and the raw id, because rows exist under both.
 *
 * Fails open. The store being unreachable must not take routing down with it.
 * "Disabled" here is an operator display preference — the list lives in `kv`
 * under one scope, with no per-key scoping, no audit trail and no validity
 * window — so availability wins over enforcement. The failure is logged rather
 * than swallowed: an accepted risk has to be a visible one, otherwise a store
 * blip silently makes disabled models callable again with nothing to show for it.
 */
export async function isModelDisabled(provider: string, model: string): Promise<boolean> {
  if (!provider || !model) return false;
  try {
    const disabled = await getDisabledModels();
    const alias: string = getProviderAlias(provider) || provider;
    const list: string[] = disabled[alias] || disabled[provider] || [];
    return list.includes(model);
  } catch (error) {
    log.warn(
      "ROUTING",
      `Disabled-model list unreadable for ${provider}/${model} — failing open, the model stays callable: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return false;
  }
}

/** Guard for the request path: error Response when the model is off, else null. */
export async function assertModelEnabled(provider: string, model: string): Promise<Response | null> {
  if (!(await isModelDisabled(provider, model))) return null;
  return errorResponse(HTTP_STATUS.NOT_FOUND, `Model ${provider}/${model} is disabled`);
}

/**
 * Check if model is a combo and get models list
 * @returns Array of models or null if not a combo
 */
export async function getComboModels(modelStr: string): Promise<string[] | null> {
  if (modelStr.includes("/")) return null;

  const combo = await getComboByName(modelStr) as unknown as Combo | null;
  if (combo && combo.models && combo.models.length > 0) {
    return combo.models;
  }
  return null;
}
