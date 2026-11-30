import "server-only";

import { buildModelsList } from "@/server/application/use-cases/http/v1/models/buildModelsList";
import { LLM_KIND } from "@/server/application/use-cases/http/v1/models/modelsListTypes";
import { handleChat } from "@/server/llm-gateway/chat";
import { handleSearch } from "@/server/llm-gateway/search";
import { initTranslators } from "@/server/llm-gateway/translator";
import { runDecision } from "@/server/decisions/systemOne/router";
import type { DecisionRequest } from "@/server/decisions/systemOne/types";
import { isAllowedByAccess } from "@/server/llm-gateway/application/accessScope";
import { runCodeMode } from "@/server/plugin-core/sandbox/runCodeMode";
import { CODE_MODE_PLUGIN_ID, CODE_MODE_TOOL_NAME } from "@/shared/harness/sessionTools";

// A stateless MCP server on the gateway (`POST /mcp`, Streamable HTTP with
// single JSON responses), ported from freellmapi's routes/mcp.ts. It lets an
// MCP client (Claude Code, Cursor, ChatGPT connectors…) use this account's
// models, web search and System One decisions as tools. Hand-rolled JSON-RPC:
// a tools-only stateless server is five methods, not worth an SDK. Auth is the
// gateway's own (gatewayRoute), so every tool runs as the key's account.

const PROTOCOL_VERSION = "2025-06-18";
const MAX_CHAT_TOKENS = 4_096;

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
type ToolResult = { content: Array<{ type: "text"; text: string }>; structuredContent?: unknown; isError?: boolean };
type Tool = {
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: Record<string, boolean>;
  run: (args: Record<string, unknown>, request: Request) => Promise<ToolResult>;
};

const textResult = (value: unknown): ToolResult => ({
  content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
  ...(typeof value === "string" ? {} : { structuredContent: value }),
});
const errorResult = (message: string): ToolResult => ({ content: [{ type: "text", text: message }], isError: true });

/** Re-enters a gateway handler as the same caller: same headers, a new body. */
function innerRequest(request: Request, path: string, body: unknown): Request {
  const headers = new Headers(request.headers);
  headers.set("content-type", "application/json");
  headers.delete("content-length");
  return new Request(new URL(path, request.url), { method: "POST", headers, body: JSON.stringify(body), signal: request.signal });
}

async function upstreamJson(response: Response): Promise<Record<string, unknown>> {
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) throw new Error(String((data.error as { message?: unknown } | undefined)?.message ?? `HTTP ${response.status}`));
  return data;
}

const str = (value: unknown, name: string): string => {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${name} is required`);
  return value;
};

let translatorsReady = false;

const TOOLS: Record<string, Tool> = {
  list_models: {
    description: "List the chat models this API key can use, by id.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async () => {
      const models = (await buildModelsList([LLM_KIND], {})) as Array<{ id?: string }>;
      return textResult({ models: models.map((m) => m.id).filter(Boolean) });
    },
  },
  chat: {
    description: "Run one non-streaming chat completion on a model or combo of this account and return its text.",
    inputSchema: {
      type: "object",
      properties: {
        model: { type: "string", description: "Model or combo id (see list_models)." },
        prompt: { type: "string", description: "The user message." },
        system: { type: "string", description: "Optional system prompt." },
        max_tokens: { type: "integer", minimum: 1, maximum: MAX_CHAT_TOKENS },
      },
      required: ["model", "prompt"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
    run: async (args, request) => {
      if (!translatorsReady) {
        await initTranslators();
        translatorsReady = true;
      }
      const messages = [
        ...(typeof args.system === "string" && args.system ? [{ role: "system", content: args.system }] : []),
        { role: "user", content: str(args.prompt, "prompt") },
      ];
      const maxTokens = Math.min(Number(args.max_tokens) || MAX_CHAT_TOKENS, MAX_CHAT_TOKENS);
      const data = await upstreamJson(await handleChat(innerRequest(request, "/api/v1/chat/completions", {
        model: str(args.model, "model"), messages, stream: false, max_tokens: maxTokens,
      })));
      const choice = (data.choices as Array<{ message?: { content?: unknown } }> | undefined)?.[0];
      return textResult(typeof choice?.message?.content === "string" ? choice.message.content : "");
    },
  },
  web_search: {
    description: "Search the web through one of this account's search providers. `parallel` and `keenable` work without a key.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        provider: { type: "string", description: "Search provider or combo id; defaults to parallel." },
        max_results: { type: "integer", minimum: 1, maximum: 20 },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
    run: async (args, request) => {
      const provider = typeof args.provider === "string" && args.provider ? args.provider : "parallel";
      const data = await upstreamJson(await handleSearch(innerRequest(request, "/api/v1/search", {
        query: str(args.query, "query"), provider, max_results: Number(args.max_results) || 5,
      })));
      const results = (data.results as Array<Record<string, unknown>> | undefined) ?? [];
      return textResult({ provider: data.provider, results: results.map((r) => ({ title: r.title, url: r.url, snippet: r.snippet })) });
    },
  },
  decide: {
    description: "Ask a System One decision model typed questions (choice, noul = yes/no probability, score) about a piece of state.",
    inputSchema: {
      type: "object",
      properties: {
        state: { description: "The text or JSON object being judged." },
        questions: { type: "object", description: "id → { type: choice|noul|score, instructions, criteria }" },
        model: { type: "string", description: "Decision model id, or auto." },
      },
      required: ["state", "questions"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
    run: async (args, request) => {
      if (!args.questions || typeof args.questions !== "object") throw new Error("questions is required");
      const body = { state: args.state, questions: args.questions } as DecisionRequest;
      return textResult(await runDecision(body, { model: typeof args.model === "string" ? args.model : undefined, signal: request.signal }));
    },
  },
};

const CODE_MODE_BUDGET_MS = 60_000;

/**
 * Code Mode over this server's own tools: one call can list models, fan a
 * prompt out to several and search the web, returning only the comparison. The
 * key's credentials stay in `request`; the sandbox only sees `catalog` and
 * `tools.<name>(args)`. Listed only when the key's access policy allows the
 * Code Mode plugin.
 */
TOOLS[CODE_MODE_TOOL_NAME] = {
  description:
    "Run JavaScript in an isolated sandbox (no network, no filesystem) against this server's other tools. Write an async arrow function or a body with await/return; `catalog` lists the tools with their input schemas and `await tools.<name>(args)` calls one and returns its structured result (a failed call throws). Use Promise.all for independent calls, console.log to report progress, and return only the data you need.",
  inputSchema: {
    type: "object",
    properties: { code: { type: "string", description: "async () => { ... } — or a function body." } },
    required: ["code"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false, openWorldHint: true },
  run: async (args, request) => {
    const inner = Object.entries(TOOLS).filter(([name]) => name !== CODE_MODE_TOOL_NAME);
    const outcome = await runCodeMode({
      code: str(args.code, "code"),
      catalog: inner.map(([name, t]) => ({ name, description: t.description, inputSchema: t.inputSchema, source: "modelhub" })),
      deadline: Date.now() + CODE_MODE_BUDGET_MS,
      callTool: async (name, toolArgs) => {
        const tool = inner.find(([innerName]) => innerName === name)?.[1];
        if (!tool) throw new Error(`Unknown tool: ${name}`);
        if (request.signal.aborted) throw new Error("request aborted");
        const result = await tool.run(toolArgs, request);
        if (result.isError) throw new Error(result.content[0]?.text ?? "tool failed");
        return result.structuredContent ?? result.content[0]?.text ?? null;
      },
    });
    return outcome.ok ? textResult(outcome) : { ...textResult(outcome), isError: true };
  },
};

const toolAllowed = (name: string) =>
  name !== CODE_MODE_TOOL_NAME || isAllowedByAccess("plugins", CODE_MODE_PLUGIN_ID);

const rpcResult = (id: Rpc["id"], result: unknown) => ({ jsonrpc: "2.0", id: id ?? null, result });
const rpcError = (id: Rpc["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

async function dispatch(msg: Rpc, request: Request): Promise<unknown> {
  switch (msg.method) {
    case "initialize":
      return rpcResult(msg.id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "modelhub", version: "1.0.0" },
        instructions: "Use list_models to pick a model, chat to run one, web_search for fresh information, decide for typed probability judgments, execute_code to chain several in one call.",
      });
    case "ping":
      return rpcResult(msg.id, {});
    case "tools/list":
      return rpcResult(msg.id, {
        tools: Object.entries(TOOLS).filter(([name]) => toolAllowed(name)).map(([name, t]) => ({ name, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations })),
      });
    case "tools/call": {
      const name = msg.params?.name;
      const tool = typeof name === "string" && Object.hasOwn(TOOLS, name) && toolAllowed(name) ? TOOLS[name] : undefined;
      if (!tool) return rpcError(msg.id, -32602, `Unknown tool: ${String(name)}`);
      try {
        return rpcResult(msg.id, await tool.run((msg.params?.arguments as Record<string, unknown>) ?? {}, request));
      } catch (error) {
        // A failing tool is a tool result with isError, not a protocol error.
        return rpcResult(msg.id, errorResult(error instanceof Error ? error.message : "tool failed"));
      }
    }
    default:
      return rpcError(msg.id, -32601, `Method not found: ${String(msg.method)}`);
  }
}

const json = (body: unknown, status = 200) => Response.json(body, { status });

export async function handleMcpPOST(request: Request): Promise<Response> {
  const msg = (await request.json().catch(() => undefined)) as Rpc | Rpc[] | undefined;
  if (Array.isArray(msg)) return json(rpcError(null, -32600, "Batch requests are not supported"), 400);
  if (!msg || typeof msg !== "object" || typeof msg.method !== "string") return json(rpcError(null, -32600, "Expected a JSON-RPC request object"), 400);
  const response = await dispatch(msg, request);
  // A notification (no id) is acknowledged without a body.
  if (msg.id === undefined) return new Response(null, { status: 202 });
  return json(response);
}

export function handleMcpNotAllowed(): Response {
  return new Response(JSON.stringify(rpcError(null, -32000, "This MCP server is stateless: POST JSON-RPC messages to /mcp")), {
    status: 405,
    headers: { allow: "POST", "content-type": "application/json" },
  });
}
