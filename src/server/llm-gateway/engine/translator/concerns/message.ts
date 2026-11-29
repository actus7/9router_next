import { OPENAI_BLOCK } from "../schema/index";

// Collapse an OpenAI content-part array: a lone text part becomes a plain string,
// otherwise the array is returned as-is. A cache-aware target keeps a marked part.
export function collapseTextParts(parts: Array<Record<string, unknown>>, opts: { preserveCacheControl?: boolean } = {}): string | Array<Record<string, unknown>> {
  return parts.length === 1 && parts[0].type === OPENAI_BLOCK.TEXT
    && !(opts.preserveCacheControl && parts[0].cache_control) ? (parts[0].text as string) : parts;
}

// Claude Code opens its system prompt with a per-turn billing line
// (`x-anthropic-billing-header: cc_version=…; cch=…`). Left in a cached system
// block it changes every turn and splits the prompt cache in two.
export function stripAnthropicBillingHeader(text: unknown): string {
  if (typeof text !== "string") return "";
  return text.replace(/^x-anthropic-billing-header:[^\n]*(?:\r?\n)?/i, "");
}
