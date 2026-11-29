import { register, type TranslationOptions } from "../registry";
import { FORMATS } from "../formats";
import { adjustMaxTokens } from "../formats/maxTokens";
import { encodeDataUri } from "../concerns/image";
import { ROLE, OPENAI_BLOCK, CLAUDE_BLOCK } from "../schema/index";
import { collapseTextParts, stripAnthropicBillingHeader } from "../concerns/message";



// Convert Claude request to OpenAI format
export function claudeToOpenAIRequest(model: string, body: Record<string, unknown>, stream: boolean, _credentials?: unknown, opts: TranslationOptions = {}) {
  const result: { messages: Record<string, unknown>[]; [key: string]: unknown } = {
    model: model,
    messages: [],
    stream: stream
  };

  // Max tokens
  if (body.max_tokens) {
    result.max_tokens = adjustMaxTokens(body);
  }

  // Temperature
  if (body.temperature !== undefined) {
    result.temperature = body.temperature;
  }
  if (body.top_p !== undefined) result.top_p = body.top_p;
  if (Array.isArray(body.stop_sequences) && body.stop_sequences.length > 0) {
    result.stop = body.stop_sequences;
  }

  // System message
  if (body.system) {
    let systemContent: string | Record<string, unknown>[] = Array.isArray(body.system)
      ? (body.system as Record<string, unknown>[]).map((s: Record<string, unknown>) => stripAnthropicBillingHeader(s.text || "")).filter(Boolean).join("\n")
      : stripAnthropicBillingHeader(body.system);

    // Cache-aware target: keep the marked system blocks and their boundaries.
    if (opts.preserveCacheControl && Array.isArray(body.system) && (body.system as Record<string, unknown>[]).some((s) => s.cache_control)) {
      const systemParts: Record<string, unknown>[] = [];
      for (const block of body.system as Record<string, unknown>[]) {
        const text = stripAnthropicBillingHeader(block.text || "");
        if (text) systemParts.push({ type: OPENAI_BLOCK.TEXT, text, ...(block.cache_control ? { cache_control: block.cache_control } : {}) });
        // A billing-only block removed must not take its prefix cache boundary with it.
        else if (block.cache_control && systemParts.length) systemParts[systemParts.length - 1].cache_control = block.cache_control;
      }
      systemContent = systemParts.some((s) => s.cache_control) ? systemParts : systemParts.map((s) => s.text).join("\n");
    }

    if (Array.isArray(systemContent) ? systemContent.length > 0 : systemContent) {
      result.messages.push({
        role: ROLE.SYSTEM,
        content: systemContent
      });
    }
  }

  // Convert messages
  if (body.messages && Array.isArray(body.messages)) {
    for (let i = 0; i < body.messages.length; i++) {
      const msg = body.messages[i] as Record<string, unknown>;
      const converted = convertClaudeMessage(msg, opts);
      if (converted) {
        // Handle array of messages (multiple tool results)
        if (Array.isArray(converted)) {
          result.messages.push(...converted);
        } else {
          result.messages.push(converted);
        }
      }
    }
  }

  // Fix missing tool responses - OpenAI requires every tool_call to have a response.
  // Local variant: scans contiguous tool replies + inserts "[No response received]"
  // (distinct from the global immediate-next check in concerns/toolCall, runs on the openai leg).
  fixMissingToolResponsesOpenAI(result.messages);

  // Tools
  if (body.tools && Array.isArray(body.tools)) {
    result.tools = (body.tools as Record<string, unknown>[]).map((tool: Record<string, unknown>) => ({
      type: OPENAI_BLOCK.FUNCTION,
      function: {
        name: tool.name,
        description: String(tool.description || ""),
        parameters: tool.input_schema || { type: "object", properties: {} }
      }
    }));
  }

  // Tool choice
  if (body.tool_choice) {
    result.tool_choice = convertToolChoice(body.tool_choice);
    if ((body.tool_choice as Record<string, unknown>).disable_parallel_tool_use === true) {
      result.parallel_tool_calls = false;
    }
  }

  if (body.reasoning_effort !== undefined) {
    result.reasoning_effort = body.reasoning_effort;
  } else if ((body.reasoning as Record<string, unknown>)?.effort !== undefined) {
    result.reasoning_effort = (body.reasoning as Record<string, unknown>).effort;
  }

  if (body.reasoning !== undefined) {
    result.reasoning = body.reasoning;
  }

  return result;
}

// Fix missing tool responses - add empty responses for tool_calls without responses
function fixMissingToolResponsesOpenAI(messages: Record<string, unknown>[]) {
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (msg.role === ROLE.ASSISTANT && msg.tool_calls && (msg.tool_calls as unknown[]).length > 0) {
      const toolCallIds = (msg.tool_calls as Record<string, unknown>[]).map((tc: Record<string, unknown>) => tc.id);
      
      // Collect all tool response IDs that IMMEDIATELY follow this assistant message
      const respondedIds = new Set();
      let insertPosition = i + 1;
      for (let j = i + 1; j < messages.length; j++) {
        const nextMsg = messages[j];
        if (nextMsg.role === ROLE.TOOL && nextMsg.tool_call_id) {
          respondedIds.add(nextMsg.tool_call_id);
          insertPosition = j + 1;
        } else {
          break;
        }
      }
      
      // Find missing responses and insert them
      const missingIds = toolCallIds.filter((id: unknown) => !respondedIds.has(id));
      
      if (missingIds.length > 0) {
        const missingResponses = missingIds.map((id: unknown) => ({
          role: ROLE.TOOL,
          tool_call_id: id,
          content: "[No response received]"
        }));
        messages.splice(insertPosition, 0, ...missingResponses);
        i = insertPosition + missingResponses.length - 1;
      }
    }
  }
}

// Wrap mid-conversation system text so it ends as a user turn (avoids Anthropic prefill 400).
// Uses <instructions> tags that Claude models treat as authoritative directives.
function systemReminderText(content: unknown): string {
  const parts = Array.isArray(content)
    ? (content as Record<string, unknown>[]).filter((c: Record<string, unknown>) => c?.type === CLAUDE_BLOCK.TEXT).map((c: Record<string, unknown>) => (c.text as string) || "")
    : [typeof content === "string" ? content : ""];
  const text = parts.filter(Boolean).join("\n");
  if (!text.trim()) return "";
  return `<instructions>\n${text}\n</instructions>`;
}

// Convert single Claude message - returns single message or array of messages
function convertClaudeMessage(msg: Record<string, unknown>, opts: TranslationOptions = {}): Record<string, unknown> | Record<string, unknown>[] | null {
  // Mid-conversation system message -> user (per Anthropic placement rules)
  if (msg.role === ROLE.SYSTEM) {
    const text = systemReminderText(msg.content);
    return text ? { role: ROLE.USER, content: text } : null;
  }

  const role = msg.role === ROLE.USER || msg.role === ROLE.TOOL ? ROLE.USER : ROLE.ASSISTANT;
  
  // Simple string content
  if (typeof msg.content === "string") {
    return { role, content: msg.content };
  }

  // Array content
  if (Array.isArray(msg.content)) {
    const parts: Record<string, unknown>[] = [];
    const toolCalls: Record<string, unknown>[] = [];
    const toolResults: Record<string, unknown>[] = [];
    const toolImages: Record<string, unknown>[] = [];

    for (const block of msg.content as Record<string, unknown>[]) {
      switch (block.type) {
        case CLAUDE_BLOCK.TEXT:
          parts.push({ type: OPENAI_BLOCK.TEXT, text: block.text, ...(opts.preserveCacheControl && block.cache_control ? { cache_control: block.cache_control } : {}) });
          break;

        case CLAUDE_BLOCK.IMAGE: {
          const imagePart = claudeImageToOpenAI(block);
          if (imagePart) parts.push(imagePart);
          break;
        }

        case CLAUDE_BLOCK.TOOL_USE:
          toolCalls.push({
            id: block.id,
            type: OPENAI_BLOCK.FUNCTION,
            function: {
              name: block.name,
              arguments: JSON.stringify(block.input || {})
            }
          });
          break;

        case CLAUDE_BLOCK.TOOL_RESULT: {
          let resultContent = "";
          if (typeof block.content === "string") {
            resultContent = block.content;
          } else if (Array.isArray(block.content)) {
            const items = block.content as Record<string, unknown>[];
            // OpenAI tool messages are text-only. Images (Claude Code
            // screenshots) follow as a user turn instead of being serialized
            // as base64 text, which cost the whole image in tokens.
            const images = items.map(claudeImageToOpenAI).filter((p): p is Record<string, unknown> => !!p);
            toolImages.push(...images);
            resultContent = items
              .filter((c: Record<string, unknown>) => c.type === CLAUDE_BLOCK.TEXT)
              .map((c: Record<string, unknown>) => c.text)
              .join("\n") || (images.length ? "[image attached below]" : JSON.stringify(block.content));
          } else if (block.content) {
            resultContent = JSON.stringify(block.content);
          }
          if (block.is_error === true) resultContent = `Error: ${resultContent}`;
          
          toolResults.push({
            role: ROLE.TOOL,
            tool_call_id: block.tool_use_id,
            content: resultContent
          });
          break;
        }
      }
    }

    // If has tool results, return array of tool messages
    if (toolResults.length > 0) {
      const userParts = [...toolImages, ...parts];
      if (userParts.length > 0) {
        return [...toolResults, { role: ROLE.USER, content: collapseTextParts(userParts, opts) }];
      }
      return toolResults;
    }

    // If has tool calls, return assistant message with tool_calls
    if (toolCalls.length > 0) {
      const result: Record<string, unknown> = { role: ROLE.ASSISTANT };
      if (parts.length > 0) {
        result.content = collapseTextParts(parts, opts);
      }
      result.tool_calls = toolCalls;
      return result;
    }

    // Return content
    if (parts.length > 0) {
      return {
        role,
        content: collapseTextParts(parts, opts)
      };
    }
    
    // Empty content array
    if ((msg.content as unknown[]).length === 0) {
      return { role, content: "" };
    }
  }

  return null;
}

function claudeImageToOpenAI(block: Record<string, unknown>): Record<string, unknown> | null {
  if (block?.type !== CLAUDE_BLOCK.IMAGE) return null;
  const source = block.source as Record<string, unknown> | undefined;
  if (source?.type === "base64") {
    return { type: OPENAI_BLOCK.IMAGE_URL, image_url: { url: encodeDataUri(source.media_type as string, source.data as string) } };
  }
  if (source?.type === "url" && typeof source.url === "string") {
    return { type: OPENAI_BLOCK.IMAGE_URL, image_url: { url: source.url } };
  }
  return null;
}

// Convert tool choice
function convertToolChoice(choice: unknown): unknown {
  if (!choice) return "auto";
  if (typeof choice === "string") return choice;
  
  const choiceObj = choice as Record<string, unknown>;
  switch (choiceObj.type) {
    case "auto": return "auto";
    case "any": return "required";
    case "none": return "none";
    case "tool": return { type: OPENAI_BLOCK.FUNCTION, function: { name: (choiceObj as Record<string, unknown>).name } };
    default: return "auto";
  }
}

// Register
register(FORMATS.CLAUDE, FORMATS.OPENAI, claudeToOpenAIRequest, null);
