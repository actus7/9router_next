/**
 * Kiro CreateResponse protocol adapter (POST runtime.<region>.kiro.dev/v1/responses).
 *
 * Accounts enrolled in Kiro's create_response_api experiment get
 * 429 USER_REQUEST_RATE_EXCEEDED on generateAssistantResponse even with quota
 * left. This module rebuilds the same turn as a CreateResponse request and turns
 * its SSE events back into OpenAI chat-completion chunks.
 * Ported from decolua/9router (0957919).
 */

import { KIRO_RUNTIME_REGIONS } from "../config/kiroConstants";
import { KIRO_IDE_VERSION } from "../shared/kiroIdentity";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type KiroJson = Record<string, any>;

export interface KiroCreateResponseCredentials {
  accessToken?: string | null;
  apiKey?: string | null;
  providerSpecificData?: KiroJson | null;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const KIRO_IDE_ACP_USER_AGENT = `KiroIDE-${KIRO_IDE_VERSION}-KiroIDE/acp-client`;

const STOP_REASON_MAP: Record<string, string> = {
  max_output_tokens: "length",
  content_filter: "content_filter",
  compaction_required_for_model_handoff: "length",
};

/**
 * CreateResponse URL for a region. The region is spliced into the hostname that
 * receives the bearer token, so only an allowlisted runtime region may reach it;
 * anything else keeps us-east-1.
 */
export function buildKiroCreateResponseUrl(region: string = "us-east-1"): string {
  const requested = typeof region === "string" ? region.trim() : "";
  const reg = KIRO_RUNTIME_REGIONS.has(requested) ? requested : "us-east-1";
  return `https://runtime.${reg}.kiro.dev/v1/responses`;
}

function toolResultText(content: KiroJson[] | undefined): string {
  return (content || []).map((p) => p.text ?? "").join("\n");
}

function userInputItems(u: KiroJson): KiroJson[] {
  const items: KiroJson[] = [];
  for (const r of u.userInputMessageContext?.toolResults || []) {
    items.push({ type: "function_call_output", call_id: r.toolUseId, output: toolResultText(r.content) });
  }
  const images = (u.images || [])
    .filter((img: KiroJson) => img.source?.bytes)
    .map((img: KiroJson) => ({
      type: "input_image",
      image_url: `data:image/${String(img.format || "png").toLowerCase()};base64,${img.source.bytes}`,
    }));
  const text = typeof u.content === "string" ? u.content : "";
  if (images.length > 0) {
    items.push({
      role: "user",
      content: [...(text ? [{ type: "input_text", text }] : []), ...images],
    });
  } else if (text) {
    items.push({ role: "user", content: text });
  }
  return items;
}

function assistantItems(m: KiroJson): KiroJson[] {
  const items: KiroJson[] = [];
  if (typeof m.content === "string" && m.content) items.push({ role: "assistant", content: m.content });
  for (const c of m.toolUses || []) {
    items.push({
      type: "function_call",
      call_id: c.toolUseId,
      name: c.name,
      arguments: typeof c.input === "string" ? c.input : JSON.stringify(c.input ?? {}),
    });
  }
  return items;
}

function reasoningConfig(f: KiroJson | undefined): KiroJson | undefined {
  if (!f || typeof f !== "object") return undefined;
  const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);
  const type = str(f.thinking?.type);
  const effort = str(f.output_config?.effort) ?? str(f.reasoning?.effort);
  const summary = str(f.thinking?.display);
  if (!type && !effort && !summary) return undefined;
  return {
    ...(type ? { type } : {}),
    ...(effort ? { effort } : {}),
    ...(summary ? { summary } : {}),
  };
}

/** Converts a Kiro conversationState body into a CreateResponse request body. */
export function buildKiroCreateResponseBody({
  body,
  credentials,
  model,
}: {
  body: KiroJson;
  credentials?: KiroCreateResponseCredentials | null;
  model: string;
}): KiroJson {
  const cs = body?.conversationState;
  const current = cs?.currentMessage;
  const turns: KiroJson[] = [...(cs?.history || []), current].filter(Boolean);

  const input: KiroJson[] = [];
  for (const turn of turns) {
    if (turn.userInputMessage) input.push(...userInputItems(turn.userInputMessage));
    if (turn.assistantResponseMessage) input.push(...assistantItems(turn.assistantResponseMessage));
  }

  const tools: KiroJson[] = [];
  for (const t of current?.userInputMessage?.userInputMessageContext?.tools || []) {
    const s = t.toolSpecification;
    if (s?.name) {
      tools.push({
        type: "function",
        name: s.name,
        description: s.description || "",
        parameters: s.inputSchema?.json || {},
      });
    }
  }

  const reasoning = reasoningConfig(body?.additionalModelRequestFields);
  const profileArn = body?.profileArn || credentials?.providerSpecificData?.profileArn || undefined;
  const conversationId = cs?.conversationId;
  const resolvedModel = current?.userInputMessage?.modelId || body?._kiroUpstreamModel || model;

  return {
    model: resolvedModel,
    input,
    ...(tools.length ? { tools } : {}),
    stream: true,
    origin: current?.userInputMessage?.origin || "AI_EDITOR",
    ...(profileArn ? { profileArn } : {}),
    metadata: {
      "kiro:agent_mode": "vibe",
      ...(conversationId ? { "kiro:conversation_id": conversationId } : {}),
    },
    ...(reasoning ? { reasoning } : {}),
  };
}

/** Request headers for CreateResponse. */
export function buildKiroCreateResponseHeaders({
  credentials,
  body,
}: {
  credentials?: KiroCreateResponseCredentials | null;
  body?: KiroJson;
}): Record<string, string> {
  const token = credentials?.accessToken || credentials?.apiKey || "";
  const authMethod = credentials?.providerSpecificData?.authMethod;
  const profileArn = credentials?.providerSpecificData?.profileArn || body?.profileArn;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
    "x-amzn-kiro-origin": "AI_EDITOR",
    "x-amzn-codewhisperer-optout": "true",
    "User-Agent": KIRO_IDE_ACP_USER_AGENT,
    "x-amzn-kiro-attempt": "1;max=3",
  };
  if (profileArn) headers["x-amzn-kiro-profile"] = profileArn;
  if (authMethod === "api_key" && (credentials?.apiKey || credentials?.accessToken)) {
    headers.TokenType = "API_KEY";
  } else if (authMethod === "external_idp") {
    headers.TokenType = "EXTERNAL_IDP";
  }
  if (credentials?.accessToken) headers["x-amz-sso-bearer"] = credentials.accessToken;
  return headers;
}

/** Per-stream state for turning CreateResponse events into chat-completion chunks. */
interface ChunkState {
  id: string;
  created: number;
  model: string;
  toolIdx: number;
  curCallId: string | null;
  openCalls: Set<string>;
  arguedCalls: Set<string>;
  hasToolCalls: boolean;
  emittedRole: boolean;
}

function chunkBytes(state: ChunkState, delta: KiroJson, finish: string | null = null, usage?: KiroJson): Uint8Array {
  const chunk = {
    id: state.id,
    object: "chat.completion.chunk",
    created: state.created,
    model: state.model,
    choices: [{ index: 0, delta, finish_reason: finish }],
    ...(usage ? { usage } : {}),
  };
  return encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`);
}

/** Text-like delta: the first one carries the assistant role. */
function contentDelta(state: ChunkState, key: "content" | "reasoning_content", text: string): KiroJson {
  const delta = state.emittedRole ? { [key]: text } : { role: "assistant", [key]: text };
  state.emittedRole = true;
  return delta;
}

function usageOf(res: KiroJson): KiroJson | undefined {
  if (!res.usage) return undefined;
  const prompt = res.usage.input_tokens || 0;
  const completion = res.usage.output_tokens || 0;
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion };
}

/** Maps one CreateResponse event to zero or more enqueued chunks. */
function processEvent(event: KiroJson, state: ChunkState, emit: (bytes: Uint8Array) => void): void {
  const type: string = event?.type ?? "";

  if (type === "response.output_text.delta" && typeof event.delta === "string") {
    emit(chunkBytes(state, contentDelta(state, "content", event.delta)));
  } else if (
    (type === "response.reasoning_text.delta" || type === "response.reasoning.delta") &&
    typeof event.delta === "string"
  ) {
    emit(chunkBytes(state, contentDelta(state, "reasoning_content", event.delta)));
  } else if (type === "response.refusal.delta" && typeof event.delta === "string") {
    emit(chunkBytes(state, contentDelta(state, "content", event.delta)));
  } else if (type === "response.refusal.done" && typeof event.refusal === "string" && event.refusal) {
    emit(chunkBytes(state, { content: event.refusal }));
  } else if (type === "response.output_item.added" && event.item?.type === "function_call") {
    state.curCallId = event.item.call_id ?? event.item.id ?? "";
    state.openCalls.add(state.curCallId as string);
    state.hasToolCalls = true;
    state.toolIdx++;
    state.emittedRole = true;
    emit(
      chunkBytes(state, {
        tool_calls: [
          {
            index: state.toolIdx,
            id: state.curCallId,
            type: "function",
            function: { name: event.item.name || "", arguments: "" },
          },
        ],
      })
    );
  } else if (type === "response.function_call_arguments.delta" && typeof event.delta === "string") {
    if (state.curCallId) state.arguedCalls.add(state.curCallId);
    emit(chunkBytes(state, { tool_calls: [{ index: state.toolIdx, function: { arguments: event.delta } }] }));
  } else if (type === "response.output_item.done" && event.item?.type === "function_call") {
    const callId: string = event.item.call_id ?? event.item.id ?? "";
    if (state.openCalls.has(callId)) {
      state.openCalls.delete(callId);
      // Arguments already streamed as deltas are not sent twice.
      const streamed = state.arguedCalls.delete(callId);
      if (!streamed && event.item.arguments) {
        emit(chunkBytes(state, { tool_calls: [{ index: state.toolIdx, function: { arguments: event.item.arguments } }] }));
      }
    }
  } else if (type === "response.completed" || type === "response.incomplete") {
    const res: KiroJson = event.response || {};
    const incomplete = type === "response.incomplete" || res.status === "incomplete";
    const reason = incomplete ? STOP_REASON_MAP[res.incomplete_details?.reason ?? ""] : undefined;
    const finish = reason || (state.hasToolCalls ? "tool_calls" : "stop");
    emit(chunkBytes(state, {}, finish, usageOf(res)));
  } else if (type === "error" || type === "response.failed") {
    const err = type === "error" ? event.error : event.response?.error;
    throw new Error(`CreateResponse stream failed: ${JSON.stringify(err ?? {})}`);
  }
}

/** Converts a CreateResponse SSE stream into an OpenAI chat-completion chunk stream. */
export function transformCreateResponseStreamToSSE(responseStream: ReadableStream<Uint8Array>, model: string): ReadableStream<Uint8Array> {
  const state: ChunkState = {
    id: `chatcmpl-cr-${Date.now()}`,
    created: Math.floor(Date.now() / 1000),
    model,
    toolIdx: -1,
    curCallId: null,
    openCalls: new Set(),
    arguedCalls: new Set(),
    hasToolCalls: false,
    emittedRole: false,
  };

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = responseStream.getReader();
      const emit = (bytes: Uint8Array) => controller.enqueue(bytes);
      let buffer = "";
      try {
        for (;;) {
          const { value, done } = await reader.read();
          buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = done ? "" : (lines.pop() ?? "");
          for (const raw of lines) {
            const line = raw.replace(/\r$/, "").trim();
            if (!line.startsWith("data:")) continue;
            const dataStr = line.slice(5).trim();
            if (!dataStr || dataStr === "[DONE]") continue;
            let parsed: KiroJson;
            try {
              parsed = JSON.parse(dataStr);
            } catch {
              continue;
            }
            processEvent(parsed, state, emit);
          }
          if (done) break;
        }
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
    cancel() {
      responseStream.cancel().catch(() => {});
    },
  });
}
