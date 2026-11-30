import { getSupplementalMemoryToolDefinitions } from "./agentMemory";
import {
  getMcpRuntimeToolDefinitions,
  getProposeHarnessCapabilityToolDefinition,
  type HarnessPluginDefinition,
  type RuntimeToolDefinition,
} from "./agentPlugins";
import { getLoadSkillFileToolDefinition, getSupplementalSkillAuthoringTools } from "./agentSkills";

export const CODE_MODE_PLUGIN_ID = "tool-code-mode";
export const CODE_MODE_TOOL_NAME = "execute_code";

type McpServers = Parameters<typeof getMcpRuntimeToolDefinitions>[0];

export interface SessionToolsInput {
  /** Plugins the conversation resolved to; the caller picks the catalogue. */
  plugins: readonly HarnessPluginDefinition[];
  mcpServers?: McpServers;
}

/**
 * Every tool a conversation exposes: its plugins' tools, the MCP tools of its
 * servers, and the extra tools some plugins bring along. The browser builds the
 * request from this and the worker builds Code Mode's inventory from it, so the
 * two can never disagree about what a conversation has.
 */
export function getSessionRuntimeTools({ plugins, mcpServers }: SessionToolsInput): RuntimeToolDefinition[] {
  const has = (id: string) => plugins.some((plugin) => plugin.id === id);
  return [
    ...plugins.flatMap((plugin) => (plugin.tool ? [plugin.tool] : [])),
    ...getMcpRuntimeToolDefinitions(mcpServers),
    ...(has("tool-skills") ? [getLoadSkillFileToolDefinition()] : []),
    ...(has("tool-skill-authoring") ? getSupplementalSkillAuthoringTools() : []),
    ...(has("tool-memory") ? getSupplementalMemoryToolDefinitions() : []),
    ...(has("tool-harness-governance") ? [getProposeHarnessCapabilityToolDefinition()] : []),
  ];
}

/**
 * With Code Mode on, the model is offered `execute_code` alone. The names of
 * what it can call ride in its description — a few tokens each, so the model
 * does not spend a turn finding out what exists; schemas stay in `catalog`.
 */
export function codeModeOnlyTools(tools: readonly RuntimeToolDefinition[]): RuntimeToolDefinition[] {
  const codeTool = tools.find((tool) => tool.function.name === CODE_MODE_TOOL_NAME);
  if (!codeTool) return [...tools];
  const names = tools
    .map((tool) => tool.function.name)
    .filter((name) => name !== CODE_MODE_TOOL_NAME);
  if (names.length === 0) return [codeTool];
  return [
    {
      ...codeTool,
      function: {
        ...codeTool.function,
        description: `${codeTool.function.description}\nCallable tools: ${names.join(", ")}.`,
      },
    },
  ];
}

const MCP_PREFIX = /^\[MCP: ([^\]]+)\]\s*/;

/** The `catalog` the sandbox sees: one entry per callable tool. */
export function toCodeModeCatalog(tools: readonly RuntimeToolDefinition[]) {
  return tools
    .filter((tool) => tool.function.name !== CODE_MODE_TOOL_NAME)
    .map((tool) => {
      const mcp = MCP_PREFIX.exec(tool.function.description);
      return {
        name: tool.function.name,
        description: tool.function.description.replace(MCP_PREFIX, ""),
        inputSchema: tool.function.parameters,
        source: mcp ? `mcp:${mcp[1]}` : "builtin",
      };
    });
}
