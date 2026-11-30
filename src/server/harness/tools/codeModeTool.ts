import "server-only";

import { runCodeMode } from "@/server/plugin-core/sandbox/runCodeMode";
import {
  CODE_MODE_PLUGIN_ID,
  CODE_MODE_TOOL_NAME,
  getSessionRuntimeTools,
  toCodeModeCatalog,
} from "@/shared/harness/sessionTools";
import type { ServerToolCall, ServerToolContext } from "./serverToolCall";
import { loadSessionPlugins } from "./sessionCapability";

/** Wall-clock ceiling for one `execute_code`, inside the run's own deadline. */
const CODE_MODE_BUDGET_MS = 120_000;

type Executor = (call: ServerToolCall, context: ServerToolContext) => Promise<string | null>;

function parseToolResult(text: string | null, name: string): unknown {
  if (text === null) throw new Error(`Unknown tool: ${name}`);
  try {
    return JSON.parse(text);
  } catch {
    // Guarded results carry a warning prefix in front of the JSON.
    return text;
  }
}

/**
 * `execute_code`: the model's code runs in QuickJS and every `tools.x(args)`
 * comes back here as an ordinary server tool call.
 *
 * What the code may call is the conversation's own inventory, read from the
 * persisted record — the same rule as the MCP target and the plugin gate, never
 * the `tools` the caller posted (with Code Mode on, that list is only
 * `execute_code`). Each inner call goes through `executeServerToolCall`, so its
 * gates, untrusted-content guard, write approvals and truncation hold exactly
 * as for a direct call. The run's `authorization` stays on this side.
 */
export async function executeCodeModeTool(
  args: Record<string, unknown>,
  context: ServerToolContext,
  execute: Executor,
): Promise<string> {
  const code = typeof args.code === "string" ? args.code : "";
  if (!code.trim()) return JSON.stringify({ ok: false, error: "execute_code requires code" });

  const { conversation, plugins } = await loadSessionPlugins(context.sessionId);
  if (!plugins.some((plugin) => plugin.id === CODE_MODE_PLUGIN_ID)) {
    return JSON.stringify({
      ok: false,
      error: "Code Mode is off for this conversation (or it has not synced yet)",
    });
  }
  const inventory = getSessionRuntimeTools({
    plugins,
    mcpServers: Array.isArray(conversation?.mcpServers)
      ? (conversation.mcpServers as Parameters<typeof getSessionRuntimeTools>[0]["mcpServers"])
      : undefined,
  }).filter((tool) => tool.function.name !== CODE_MODE_TOOL_NAME);

  const names = inventory.map((tool) => tool.function.name);
  const innerContext: ServerToolContext = {
    ...context,
    enabledToolNames: new Set(names),
    mcpRuntimeNames: new Set(names.filter((name) => name.startsWith("mcp_"))),
  };
  let sequence = 0;
  const outcome = await runCodeMode({
    code,
    catalog: toCodeModeCatalog(inventory),
    deadline: Math.min(context.deadline, Date.now() + CODE_MODE_BUDGET_MS),
    callTool: async (name, toolArgs) => {
      if (!innerContext.enabledToolNames.has(name)) {
        throw new Error(`Tool not available in this conversation: ${name}`);
      }
      sequence += 1;
      const text = await execute(
        { id: `code-mode-${sequence}`, name, arguments: JSON.stringify(toolArgs) },
        innerContext,
      );
      return parseToolResult(text, name);
    },
  });
  return JSON.stringify(outcome);
}
