/**
 * Strip built-in/duplicate tools when equivalent MCP tools are present.
 * Goal: reduce tool definitions token bloat for Claude clients.
 */

const DEDUP_RULES = [
  {
    // Exa MCP present → drop built-in web tools (Exa is preferred).
    triggers: ["mcp__exa__web_search_exa", "mcp__exa__web_fetch_exa"],
    strip: ["WebSearch", "WebFetch", "mcp__workspace__web_fetch"],
  },
  {
    // Tavily MCP present → drop built-in web tools.
    triggers: ["mcp__tavily__tavily_search", "mcp__tavily__tavily_extract"],
    strip: ["WebSearch", "WebFetch", "mcp__workspace__web_fetch"],
  },
  {
    // Browser MCP present → drop Cowork's duplicate Claude_in_Chrome connector.
    triggers: [/^mcp__browsermcp__/],
    strip: [/^mcp__Claude_in_Chrome__/],
  },
];

function getToolName(t: Record<string, unknown>) {
  return (t?.name as string) || (t?.function as Record<string, unknown>)?.name as string || "";
}

function matches(name: string, pattern: string | RegExp) {
  if (typeof pattern === "string") return name === pattern;
  return pattern instanceof RegExp ? pattern.test(name) : false;
}

/**
 * A `tool_reference` (Claude Code's deferred tool loading, inside a tool_result)
 * naming a stripped tool makes strict Claude-compatible upstreams reject the
 * whole request (z.ai 400 code 1210). Remove those; when nothing remains, leave
 * a text note — an empty content array is itself invalid.
 */
function cleanStrippedToolReferences(messages: unknown, stripped: Set<unknown>): void {
  if (!Array.isArray(messages) || stripped.size === 0) return;
  for (const msg of messages as Array<Record<string, unknown>>) {
    if (!Array.isArray(msg?.content)) continue;
    for (const block of msg.content as Array<Record<string, unknown>>) {
      if (block?.type !== "tool_result" || !Array.isArray(block.content)) continue;
      const parts = block.content as Array<Record<string, unknown>>;
      const removed = parts.filter((p) => p?.type === "tool_reference" && stripped.has(p.tool_name));
      if (removed.length === 0) continue;
      const kept = parts.filter((p) => !removed.includes(p));
      block.content = kept.length
        ? kept
        : [{ type: "text", text: removed.map((p) => `[Tool ${p.tool_name} is unavailable]`).join("\n") }];
    }
  }
}

function dedupeTools(tools: Record<string, unknown>[], messages?: unknown) {
  if (!Array.isArray(tools) || tools.length === 0) return { tools, stripped: [] };
  const names = tools.map(getToolName);
  const toStrip = new Set();
  for (const rule of DEDUP_RULES) {
    const hasTrigger = names.some((n) => rule.triggers.some((p) => matches(n, p)));
    if (!hasTrigger) continue;
    for (const n of names) {
      if (rule.strip.some((p) => matches(n, p))) toStrip.add(n);
    }
  }
  if (toStrip.size === 0) return { tools, stripped: [] };
  const out = tools.filter((t) => !toStrip.has(getToolName(t)));
  cleanStrippedToolReferences(messages, toStrip);
  return { tools: out, stripped: Array.from(toStrip) };
}

export { dedupeTools };
