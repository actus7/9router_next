import { FORMATS } from "./formats";
import { ensureToolCallIds, fixMissingToolResponses } from "./concerns/toolCall";
import { prepareClaudeRequest, ensureTrailingUserTurn } from "./formats/claude";
import { cloakClaudeTools } from "../utils/claudeCloaking";
import { filterToOpenAIFormat } from "./formats/openai";
import { normalizeThinkingConfig } from "../services/provider";
import { applyThinking, captureThinking } from "./concerns/thinkingUnified";
import { captureSessionId } from "../utils/sessionManager";
import { PROVIDERS } from "../providers/index";
import { requestRegistry, responseRegistry } from "./registry";

interface Credentials {
  accessToken?: string;
  apiKey?: string;
  rawHeaders?: Record<string, unknown>;
  _clientSessionId?: string | null;
  [key: string]: unknown;
}

interface RequestLogger {
  logOpenAIRequest?: (result: Record<string, unknown>) => void;
}

// Strip specific content types from messages (explicit opt-in via strip[] in PROVIDER_MODELS)
function stripContentTypes(body: Record<string, unknown>, stripList: string[] = []) {
  if (!stripList.length || !body.messages || !Array.isArray(body.messages)) return;
  const imageTypes = new Set(["image_url", "image"]);
  const audioTypes = new Set(["audio_url", "input_audio"]);
  const shouldStrip = (type: string) => {
    if (imageTypes.has(type)) return stripList.includes("image");
    if (audioTypes.has(type)) return stripList.includes("audio");
    return false;
  };
  for (const msg of body.messages as Record<string, unknown>[]) {
    if (!Array.isArray(msg.content)) continue;
    msg.content = (msg.content as Record<string, unknown>[]).filter((part: Record<string, unknown>) => !shouldStrip(part.type as string));
    if ((msg.content as unknown[]).length === 0) msg.content = "";
  }
}

// The role the client's conversation actually ended on, in the source format's own shape: not
// every source uses messages[] (Gemini: contents[], Responses/Codex: input[]). Only an explicit
// trailing model/assistant turn is real prefill and counts as "assistant"; every other tail
// (including no role at all, e.g. a function output) stays undefined so that an emptied
// trailing user turn is still restored.
export function detectClientLastRole(body: Record<string, unknown> | null | undefined): string | undefined {
  if (Array.isArray(body?.messages)) return (body!.messages as Record<string, unknown>[])[body!.messages.length - 1]?.role as string | undefined;
  const items = Array.isArray(body?.contents) ? body!.contents : Array.isArray(body?.input) ? body!.input : null;
  if (!items) return undefined;
  const role = (items as Record<string, unknown>[])[items.length - 1]?.role;
  return role === "assistant" || role === "model" ? "assistant" : undefined;
}

// Translate request: source -> openai -> target
export function translateRequest(sourceFormat: string, targetFormat: string, model: string, body: Record<string, unknown>, stream = true, credentials: Credentials | null = null, provider: string | null = null, reqLogger: RequestLogger | null = null, stripList: string[] = [], connectionId: string | null = null, _clientTool: string | null = null) {
  let result = body;
  // Role the client actually ended on, before any translator drops an emptied turn.
  const clientLastRole = detectClientLastRole(body);

  // Strip explicit content types (opt-in via strip[] in PROVIDER_MODELS entry)
  stripContentTypes(result, stripList);

  // Normalize thinking config: remove if lastMessage is not user
  normalizeThinkingConfig(result);

  // Always ensure tool_calls have id (some providers require it)
  ensureToolCallIds(result);
  
  // Kiro performs stricter source-aware reconciliation after session replay.
  // The generic helper inserts OpenAI `role: tool` messages, which a direct
  // Claude→Kiro translator cannot consume and which cannot repair partial
  // parallel tool results.
  if (targetFormat !== FORMATS.KIRO) {
    fixMissingToolResponses(result);
  }

  // Capture thinking intent from the original (pre-translation) body, before any
  // format conversion strips/renames the fields. Applied after translation.
  const thinkingIntent = captureThinking(result);

  // Capture session id from the original body (envelope still intact, e.g. antigravity request.sessionId)
  const clientSessionId = captureSessionId(result, credentials, connectionId!, targetFormat);
  // Expose to downstream translators (gemini-cli/antigravity envelopes) that run after envelope is stripped
  if (credentials) credentials._clientSessionId = clientSessionId;

  // A cache-aware OpenAI target (DashScope) keeps Claude's cache_control markers,
  // which the source→OpenAI step must not flatten away before the filter below.
  const translationOptions = {
    preserveCacheControl: targetFormat === FORMATS.OPENAI && !!(PROVIDERS[provider as string]?.quirks as Record<string, unknown>)?.preserveCacheControl,
  };

  // If same format, skip translation steps
  if (sourceFormat !== targetFormat) {
    // Direct route: if a translator is registered for this exact source:target
    // pair, use it instead of pivoting through OpenAI. This is lossless for
    // pairs like claude:kiro (avoids the claude->openai->kiro double-hop).
    const directFn = requestRegistry?.get(`${sourceFormat}:${targetFormat}`);
    if (directFn) {
      result = directFn(model, result, stream, credentials, translationOptions);
    } else {
      // Step 1: source -> openai (if source is not openai)
      if (sourceFormat !== FORMATS.OPENAI) {
        const toOpenAI = requestRegistry?.get(`${sourceFormat}:${FORMATS.OPENAI}`);
        if (toOpenAI) {
          result = toOpenAI(model, result, stream, credentials, translationOptions);
          // Log OpenAI intermediate format
          reqLogger?.logOpenAIRequest?.(result);
        }
      }

      // Step 2: openai -> target (if target is not openai)
      if (targetFormat !== FORMATS.OPENAI) {
        const fromOpenAI = requestRegistry?.get(`${FORMATS.OPENAI}:${targetFormat}`);
        if (fromOpenAI) {
          result = fromOpenAI(model, result, stream, credentials);
        }
      }
    }
  }

  // Normalize thinking to the target provider-native format (config-driven, capability-aware).
  // Kiro's GenerateAssistantResponse request does not accept the generic top-level
  // `thinking` field; its translators map thinking intent to KAS-compatible
  // systemPrompt/additionalModelRequestFields instead.
  const kiroThinkingMappedByTranslator =
    targetFormat === FORMATS.KIRO &&
    (sourceFormat === FORMATS.OPENAI || sourceFormat === FORMATS.CLAUDE);
  if (!kiroThinkingMappedByTranslator) {
    applyThinking(targetFormat, model, result, provider, thinkingIntent ?? undefined);
  }

  // Always normalize to clean OpenAI format when target is OpenAI
  // This handles hybrid requests (e.g., OpenAI messages + Claude tools)
  if (targetFormat === FORMATS.OPENAI) {
    result = filterToOpenAIFormat(result, translationOptions);
  }

  // Final step: prepare request for Claude format endpoints
  if (targetFormat === FORMATS.CLAUDE) {
    const apiKey = credentials?.accessToken || credentials?.apiKey || null;
    result = prepareClaudeRequest(result, provider, apiKey, connectionId, credentials?.rawHeaders, clientSessionId);
    if (Array.isArray(result?.messages)) result.messages = ensureTrailingUserTurn(result.messages as Record<string, unknown>[], clientLastRole);
  }

  // Claude cloaking: rename client tools with _cc suffix (anti-ban)
  // quirk: only providers flagged cloakToolsOnOAuth, and only with an OAuth token
  if ((PROVIDERS[provider as string]?.quirks as Record<string, unknown>)?.cloakToolsOnOAuth) {
    const apiKey = credentials?.accessToken || credentials?.apiKey || null;
    if (apiKey?.includes("sk-ant-oat")) {
      const { body: cloakedBody, toolNameMap } = cloakClaudeTools(result);
      result = cloakedBody;
      if ((toolNameMap?.size ?? 0) > 0) {
        result._toolNameMap = toolNameMap;
      }
    }
  }

  // Antigravity cloaking disabled
  // if (provider === FORMATS.ANTIGRAVITY && body.userAgent !== FORMATS.ANTIGRAVITY) {
  //   const { cloakedBody, toolNameMap } = AntigravityExecutor.cloakTools(result);
  //   result = cloakedBody;
  //   if (toolNameMap?.size > 0) {
  //     result._toolNameMap = toolNameMap;
  //   }
  // }

  return result;
}

// Translate response chunk: target -> openai -> source
export function translateResponse(targetFormat: string, sourceFormat: string, chunk: unknown, state: unknown) {
  // If same format, return as-is
  if (sourceFormat === targetFormat) {
    return [chunk];
  }

  let results = [chunk];
  let openaiResults = null; // Store OpenAI intermediate results

  // Direct route: if a response translator is registered for this exact
  // target:source pair, use it instead of pivoting through OpenAI. Mirrors the
  // request-side direct route (e.g. kiro:claude — KiroExecutor already emits
  // OpenAI-shaped chunks, so this converts them straight to Claude SSE).
  const directFn = responseRegistry?.get(`${targetFormat}:${sourceFormat}`);
  if (directFn) {
    const converted = directFn(chunk, state);
    return converted ? (Array.isArray(converted) ? converted : [converted]) : [];
  }

  // Step 1: target -> openai (if target is not openai)
  if (targetFormat !== FORMATS.OPENAI) {
    const toOpenAI = responseRegistry?.get(`${targetFormat}:${FORMATS.OPENAI}`);
    if (toOpenAI) {
      results = [];
      const converted = toOpenAI(chunk, state);
      if (converted) {
        results = Array.isArray(converted) ? converted : [converted];
        openaiResults = results; // Store OpenAI intermediate
      }
    }
  }

  // Step 2: openai -> source (if source is not openai)
  if (sourceFormat !== FORMATS.OPENAI) {
    const fromOpenAI = responseRegistry?.get(`${FORMATS.OPENAI}:${sourceFormat}`);
    if (fromOpenAI) {
      const finalResults = [];
      for (const r of results) {
        const converted = fromOpenAI(r, state);
        if (converted) {
          finalResults.push(...(Array.isArray(converted) ? converted : [converted]));
        }
      }
      results = finalResults;
    }
  }

  // Attach OpenAI intermediate results for logging
  if (openaiResults && sourceFormat !== FORMATS.OPENAI && targetFormat !== FORMATS.OPENAI) {
    (results as unknown as Record<string, unknown>)._openaiIntermediate = openaiResults;
  }

  return results;
}

// Check if translation needed
export function needsTranslation(sourceFormat: string, targetFormat: string) {
  return sourceFormat !== targetFormat;
}

// Initialize state for streaming response based on format
export function initState(sourceFormat: string) {
  // Base state for all formats
  const base = {
    messageId: null,
    model: null,
    textBlockStarted: false,
    thinkingBlockStarted: false,
    inThinkingBlock: false,
    currentBlockIndex: null,
    toolCalls: new Map(),
    finishReason: null,
    finishReasonSent: false,
    usage: null,
    contentBlockIndex: -1
  };

  // Add openai-responses specific fields
  if (sourceFormat === FORMATS.OPENAI_RESPONSES) {
    return {
      ...base,
      seq: 0,
      responseId: `resp_${Date.now()}`,
      created: Math.floor(Date.now() / 1000),
      started: false,
      msgTextBuf: {},
      msgItemAdded: {},
      msgContentAdded: {},
      msgItemDone: {},
      reasoningId: "",
      reasoningIndex: -1,
      reasoningBuf: "",
      reasoningPartAdded: false,
      reasoningDone: false,
      inThinking: false,
      funcArgsBuf: {},
      funcNames: {},
      funcCallIds: {},
      funcItemAdded: {},
      funcArgsDone: {},
      funcItemDone: {},
      customToolNames: new Set(),
      completedSent: false
    };
  }

  return base;
}

// Kept for backward compatibility; translators are already registered at import time.
export function initTranslators() {}

// Static side-effect imports: each module calls register() at load (works in ESM + bundler).
import "./request/claude-to-openai";
import "./request/openai-to-claude";
import "./request/gemini-to-openai";
import "./request/openai-to-gemini";
import "./request/openai-to-vertex";
import "./request/antigravity-to-openai";
import "./request/openai-responses";
import "./request/openai-to-kiro";
import "./request/openai-to-cursor";
import "./request/openai-to-ollama";
import "./request/openai-to-commandcode";
import "./request/claude-to-kiro";
import "./response/claude-to-openai";
import "./response/openai-to-claude";
import "./response/gemini-to-openai";
import "./response/openai-to-antigravity";
import "./response/openai-responses";
import "./response/kiro-to-openai";
import "./response/cursor-to-openai";
import "./response/ollama-to-openai";
import "./response/commandcode-to-openai";
import "./response/kiro-to-claude";
