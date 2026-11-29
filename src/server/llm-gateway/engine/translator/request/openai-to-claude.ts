import { register } from "../registry";
import { FORMATS } from "../formats";
import { CLAUDE_SYSTEM_PROMPT } from "../../config/appConstants";
import { adjustMaxTokens } from "../formats/maxTokens";
import { safeParseJSON } from "../concerns/json";
import { parseDataUri } from "../concerns/image";
import { extractTextContent } from "../formats/gemini";
import { stripAnthropicBillingHeader } from "../concerns/message";
import { ROLE, OPENAI_BLOCK, CLAUDE_BLOCK } from "../schema/index";
import { getCapabilitiesForModel } from "../../providers/capabilities";

// Empty prefix matches real Claude Code behavior (no tool name prefix).
// Previously "proxy_" was used but this is a detectable fingerprint difference.
const CLAUDE_OAUTH_TOOL_PREFIX = "";

// Convert OpenAI request to Claude format
export function openaiToClaudeRequest(model: string, body: Record<string, unknown>, stream: boolean) {
  // Tool name mapping for Claude OAuth (capitalizedName → originalName)
  const toolNameMap = new Map<string, string>();
  // Cap max_tokens at the model's real output ceiling (e.g. Opus 4.8 = 128000),
  // not the conservative 64000 default — otherwise a high-output model is
  // pre-clamped here before prepareClaudeRequest's model-aware step runs.
  const modelCeiling = getCapabilitiesForModel(null as unknown as string, model).maxOutput || undefined;
  const result: { messages: Record<string, unknown>[]; [key: string]: unknown } = {
    model: model,
    max_tokens: adjustMaxTokens(body, modelCeiling),
    stream: stream,
    messages: []
  };

  // Temperature
  if (body.temperature !== undefined) {
    result.temperature = body.temperature;
  }

  // Messages
  result.messages = [];
  const systemParts: string[] = [];

  if (body.messages && Array.isArray(body.messages)) {
    // Extract system messages
    for (const msg of body.messages as Record<string, unknown>[]) {
      if (msg.role === ROLE.SYSTEM) {
        // Strip the per-turn billing line part by part, so a part that held only it disappears.
        const text = typeof msg.content === "string"
          ? stripAnthropicBillingHeader(msg.content)
          : (Array.isArray(msg.content) ? msg.content as Record<string, unknown>[] : [])
            .filter((part) => part?.type === OPENAI_BLOCK.TEXT)
            .map((part) => stripAnthropicBillingHeader(part.text))
            .filter(Boolean)
            .join("\n");
        if (text) systemParts.push(text);
      }
    }

    // Filter out system messages for separate processing
    const nonSystemMessages = (body.messages as Record<string, unknown>[]).filter((m: Record<string, unknown>) => m.role !== ROLE.SYSTEM);

    // Process messages with merging logic
    // CRITICAL: tool_result must be in separate message immediately after tool_use
    let currentRole: string | undefined = undefined;
    let currentParts: Record<string, unknown>[] = [];

    const flushCurrentMessage = () => {
      if (currentRole && currentParts.length > 0) {
        result.messages.push({ role: currentRole, content: currentParts });
        currentParts = [];
      }
    };

    for (const msg of nonSystemMessages) {
      const newRole = (msg.role === ROLE.USER || msg.role === ROLE.TOOL) ? ROLE.USER : ROLE.ASSISTANT;
      const blocks = getContentBlocksFromMessage(msg, toolNameMap);
      const hasToolUse = blocks.some((b: Record<string, unknown>) => b.type === CLAUDE_BLOCK.TOOL_USE);
      const hasToolResult = blocks.some((b: Record<string, unknown>) => b.type === CLAUDE_BLOCK.TOOL_RESULT);

      // Separate tool_result from other content
      if (hasToolResult) {
        const toolResultBlocks = blocks.filter((b: Record<string, unknown>) => b.type === CLAUDE_BLOCK.TOOL_RESULT);
        const otherBlocks = blocks.filter((b: Record<string, unknown>) => b.type !== CLAUDE_BLOCK.TOOL_RESULT);

        flushCurrentMessage();

        if (toolResultBlocks.length > 0) {
          result.messages.push({ role: ROLE.USER, content: toolResultBlocks });
        }

        if (otherBlocks.length > 0) {
          currentRole = newRole;
          currentParts.push(...otherBlocks);
        }
        continue;
      }

      if (currentRole !== newRole) {
        flushCurrentMessage();
        currentRole = newRole;
      }

      currentParts.push(...blocks);

      if (hasToolUse) {
        flushCurrentMessage();
      }
    }

    flushCurrentMessage();

    // Add cache_control to last assistant message
    for (let i = result.messages.length - 1; i >= 0; i--) {
      const message = result.messages[i];
      if (message.role === ROLE.ASSISTANT && Array.isArray(message.content) && message.content.length > 0) {
        // Find the last block that can have cache_control (not thinking blocks)
        const validBlockTypes = [CLAUDE_BLOCK.TEXT, CLAUDE_BLOCK.TOOL_USE, CLAUDE_BLOCK.TOOL_RESULT, CLAUDE_BLOCK.IMAGE];
        for (let j = message.content.length - 1; j >= 0; j--) {
          const block = message.content[j] as Record<string, unknown>;
          if (validBlockTypes.includes(block.type as string)) {
            block.cache_control = { type: "ephemeral" };
            break;
          }
        }
        break;
      }
    }
  }

  // Handle response_format for JSON mode
  if (body.response_format) {
    const responseFormat = body.response_format as Record<string, unknown>;
    const jsonSchema = responseFormat.json_schema as Record<string, unknown> | undefined;
    if (responseFormat.type === "json_schema" && jsonSchema?.schema) {
      const schemaJson = JSON.stringify(jsonSchema.schema, null, 2);
      systemParts.push(`You must respond with valid JSON that strictly follows this JSON schema:
\`\`\`json
${schemaJson}
\`\`\`
Respond ONLY with the JSON object, no other text.`);
    } else if (responseFormat.type === "json_object") {
      systemParts.push("You must respond with valid JSON. Respond ONLY with a JSON object, no other text.");
    }
  }

  // System with Claude Code prompt and cache_control
  const claudeCodePrompt = { type: CLAUDE_BLOCK.TEXT, text: CLAUDE_SYSTEM_PROMPT };

  if (systemParts.length > 0) {
    const systemText = systemParts.join("\n");
    result.system = [
      claudeCodePrompt,
      { type: CLAUDE_BLOCK.TEXT, text: systemText, cache_control: { type: "ephemeral", ttl: "1h" } }
    ];
  } else {
    result.system = [claudeCodePrompt];
  }

  // Tools - convert from OpenAI format to Claude format with prefix for OAuth
  if (body.tools && Array.isArray(body.tools)) {
    result.tools = [] as Record<string, unknown>[];
    for (const tool of body.tools as Record<string, unknown>[]) {
      // Pass-through built-in tools (e.g. web_search_20250305) without prefix or conversion
      const toolType = tool.type;
      if (toolType && toolType !== OPENAI_BLOCK.FUNCTION) {
        (result.tools as Record<string, unknown>[]).push(tool);
        continue;
      }

      // Function-shaped tools arrive in two flavors from real clients:
      //   (a) openai-spec: { type: "function", function: { name, ... } }
      //   (b) legacy/loose: { function: { name, ... } }   (no parent `type`)
      // Both must yield toolData.name = "echo". Treat the bare-function shape
      // as a function tool too — Anthropic-compatible gateways (notably
      // MiniMax M3 at api.minimaxi.com) reject payloads where this branch
      // falls through with `toolData.name === undefined`, returning their
      // upstream code (2013) "invalid tool type". See #2435.
      const toolData = (tool.function ?? tool) as Record<string, unknown>;
      const originalName = toolData.name as string;

      // Claude OAuth requires prefixed tool names to avoid conflicts
      const toolName = CLAUDE_OAUTH_TOOL_PREFIX + originalName;

      // Store mapping for response translation (prefixed → original)
      toolNameMap.set(toolName, originalName);

      (result.tools as Record<string, unknown>[]).push({
        name: toolName,
        description: toolData.description || "",
        input_schema: toolData.parameters || toolData.input_schema || { type: "object", properties: {}, required: [] }
      });
    }

    if ((result.tools as Record<string, unknown>[]).length > 0) {
      (result.tools as Record<string, unknown>[])[(result.tools as Record<string, unknown>[]).length - 1].cache_control = { type: "ephemeral", ttl: "1h" };
    }
  }

  // Tool choice
  if (body.tool_choice) {
    result.tool_choice = convertOpenAIToolChoice(body.tool_choice);
  }

  // Thinking is normalized centrally by applyThinking (thinkingUnified.js) after translation.

  // Attach toolNameMap to result for response translation
  if (toolNameMap.size > 0) {
    result._toolNameMap = toolNameMap;
  }

  return result;
}

// Zed's Anthropic wire (strict serde) requires `is_error` on every tool_result;
// Anthropic treats it as optional (default false), so always emitting is safe.
function toolResultIsError(source: Record<string, unknown>): boolean {
  return source?.is_error === true || source?.status === "error";
}

// Get content blocks from single message
function getContentBlocksFromMessage(msg: Record<string, unknown>, _toolNameMap: Map<string, string> = new Map()): Record<string, unknown>[] {
  const blocks: Record<string, unknown>[] = [];

  if (msg.role === ROLE.TOOL) {
    blocks.push({
      type: CLAUDE_BLOCK.TOOL_RESULT,
      tool_use_id: msg.tool_call_id,
      content: msg.content,
      is_error: toolResultIsError(msg),
    });
  } else if (msg.role === ROLE.USER) {
    if (typeof msg.content === "string") {
      if (msg.content) {
        blocks.push({ type: CLAUDE_BLOCK.TEXT, text: msg.content });
      }
    } else if (Array.isArray(msg.content)) {
      for (const part of msg.content as Record<string, unknown>[]) {
        if (part.type === OPENAI_BLOCK.TEXT && part.text) {
          blocks.push({ type: CLAUDE_BLOCK.TEXT, text: part.text });
        } else if (part.type === CLAUDE_BLOCK.TOOL_RESULT) {
          blocks.push({
            type: CLAUDE_BLOCK.TOOL_RESULT,
            tool_use_id: part.tool_use_id,
            content: part.content,
            is_error: toolResultIsError(part),
          });
        } else if (part.type === OPENAI_BLOCK.IMAGE_URL) {
          const imgObj = part.image_url as Record<string, unknown>;
          const url = imgObj.url as string;
          const parsed = parseDataUri(url);
          if (parsed) {
            blocks.push({
              type: CLAUDE_BLOCK.IMAGE,
              source: { type: "base64", media_type: parsed.mimeType, data: parsed.base64 }
            });
          } else if (url.startsWith("http://") || url.startsWith("https://")) {
            blocks.push({
              type: CLAUDE_BLOCK.IMAGE,
              source: { type: "url", url }
            });
          }
        } else if (part.type === OPENAI_BLOCK.IMAGE && part.source) {
          blocks.push({ type: CLAUDE_BLOCK.IMAGE, source: part.source });
        } else if (part.type === OPENAI_BLOCK.FILE && part.file) {
          // OpenAI file block -> Claude document (PDF only; Claude rejects other mimes).
          const fileObj = part.file as Record<string, unknown>;
          const fileData = fileObj.file_data as string;
          const parsed = parseDataUri(fileData);
          if (parsed && parsed.mimeType === "application/pdf") {
            blocks.push({
              type: CLAUDE_BLOCK.DOCUMENT,
              source: { type: "base64", media_type: parsed.mimeType, data: parsed.base64 }
            });
          }
        }
      }
    }
  } else if (msg.role === ROLE.ASSISTANT) {
    if (Array.isArray(msg.content)) {
      for (const part of msg.content as Record<string, unknown>[]) {
        if (part.type === OPENAI_BLOCK.TEXT && part.text) {
          blocks.push({ type: CLAUDE_BLOCK.TEXT, text: part.text });
        } else if (part.type === CLAUDE_BLOCK.TOOL_USE) {
          // Tool name already has prefix from tool declarations, keep as-is
          blocks.push({ type: CLAUDE_BLOCK.TOOL_USE, id: part.id, name: part.name, input: part.input });
        } else if (part.type === CLAUDE_BLOCK.THINKING) {
          // Include thinking block but strip cache_control (not allowed on thinking blocks)
          const thinkingBlock: Record<string, unknown> = { ...part };
          delete thinkingBlock.cache_control;
          blocks.push(thinkingBlock);
        }
      }
    } else if (msg.content) {
      const text = typeof msg.content === "string" ? msg.content : extractTextContent(msg.content as string | Record<string, unknown>[], "\n");
      if (text) {
        blocks.push({ type: CLAUDE_BLOCK.TEXT, text });
      }
    }

    if (msg.tool_calls && Array.isArray(msg.tool_calls)) {
      for (const tc of msg.tool_calls as Record<string, unknown>[]) {
        if (tc.type === OPENAI_BLOCK.FUNCTION) {
          const fn = tc.function as Record<string, unknown>;
          // Apply prefix to tool name
          const toolName = CLAUDE_OAUTH_TOOL_PREFIX + fn.name;
          blocks.push({
            type: CLAUDE_BLOCK.TOOL_USE,
            id: tc.id,
            name: toolName,
            input: safeParseJSON(fn.arguments as string, fn.arguments as string)
          });
        }
      }
    }
  }

  return blocks;
}

// Convert OpenAI tool choice to Claude format.
// Claude only accepts tool_choice.type of "auto" | "any" | "tool" | "none";
// anything else (e.g. OpenAI's "function") triggers a 400, so we never pass an
// unrecognized type through.
const CLAUDE_TOOL_CHOICE_TYPES = new Set(["auto", "any", "tool", "none"]);

function convertOpenAIToolChoice(choice: unknown): Record<string, unknown> {
  if (!choice) return { type: "auto" };

  // OpenAI string forms: "auto" | "none" | "required"
  if (typeof choice === "string") {
    if (choice === "required") return { type: "any" };
    return { type: "auto" }; // "auto", "none", or anything unexpected
  }

  if (typeof choice === "object") {
    const choiceObj = choice as Record<string, unknown>;
    // OpenAI forced tool: { type: "function", function: { name } }.
    // Checked before the native pass-through below, because the OpenAI shape
    // also carries a `.type` ("function") that Claude rejects.
    const fn = choiceObj.function as Record<string, unknown> | undefined;
    if (fn?.name) {
      return { type: "tool", name: fn.name };
    }
    // Already Claude-native — only pass through types Claude actually accepts,
    // so a malformed or unknown type can never leak into the upstream request.
    if (CLAUDE_TOOL_CHOICE_TYPES.has(choiceObj.type as string)) {
      return choiceObj;
    }
  }

  return { type: "auto" };
}

// OpenAI -> Claude format for Antigravity (without system prompt modifications)
function openaiToClaudeRequestForAntigravity(model: string, body: Record<string, unknown>, stream: boolean) {
  const result = openaiToClaudeRequest(model, body, stream);

  // Remove Claude Code system prompt, keep only user's system messages
  if (result.system && Array.isArray(result.system)) {
    result.system = (result.system as Record<string, unknown>[]).filter((block: Record<string, unknown>) =>
      !block.text || !(block.text as string).includes("You are Claude Code")
    );
    if ((result.system as unknown[]).length === 0) {
      delete result.system;
    }
  }

  // Strip prefix from tool names for Antigravity (doesn't use Claude OAuth)
  if (result.tools && Array.isArray(result.tools)) {
    result.tools = (result.tools as Record<string, unknown>[]).map((tool: Record<string, unknown>) => {
      if (tool.name && (tool.name as string).startsWith(CLAUDE_OAUTH_TOOL_PREFIX)) {
        return {
          ...tool,
          name: (tool.name as string).slice(CLAUDE_OAUTH_TOOL_PREFIX.length)
        };
      }
      return tool;
    });
  }

  // Strip prefix from tool_use in messages
  if (result.messages && Array.isArray(result.messages)) {
    result.messages = result.messages.map((msg: Record<string, unknown>) => {
      if (!msg.content || !Array.isArray(msg.content)) {
        return msg;
      }

      const updatedContent = (msg.content as Record<string, unknown>[]).map((block: Record<string, unknown>) => {
        if (block.type === CLAUDE_BLOCK.TOOL_USE && block.name && (block.name as string).startsWith(CLAUDE_OAUTH_TOOL_PREFIX)) {
          return {
            ...block,
            name: (block.name as string).slice(CLAUDE_OAUTH_TOOL_PREFIX.length)
          };
        }
        return block;
      });

      return { ...msg, content: updatedContent };
    });
  }

  return result;
}

// Export for use in other translators
export { openaiToClaudeRequestForAntigravity };

// Register
register(FORMATS.OPENAI, FORMATS.CLAUDE, openaiToClaudeRequest, null);
