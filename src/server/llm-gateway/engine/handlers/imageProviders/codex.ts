// Codex (ChatGPT Plus/Pro) image generation via Responses API + SSE
import { randomUUID } from "node:crypto";
import { nowSec } from "./_base";
import { PROVIDERS } from "../../config/providers";
import { CODEX_CLIENT_VERSION } from "../../providers/codexClientVersion";

const CODEX_RESPONSES_URL = PROVIDERS["codex"].baseUrl as string;
const CODEX_USER_AGENT = `codex_cli_rs/${CODEX_CLIENT_VERSION}`;
const CODEX_VERSION = CODEX_CLIENT_VERSION;
const CODEX_ORIGINATOR = "codex_cli_rs";
const CODEX_REF_DETAIL = "high";
// Only drives the image_generation tool call; any chat model on the plan works as host.
// Fixed, not derived from the image id: retired hosts (gpt-5.5, gpt-5.6-*) are rejected upstream.
// Some ChatGPT accounts reject gpt-6-sol ("model is not supported when using Codex"), so the
// tool call is retried once on the terra host before the failure locks the model.
const CODEX_IMAGES_MAIN_MODEL = "gpt-6-sol";
const CODEX_IMAGES_FALLBACK_MAIN_MODEL = "gpt-5.6-terra";
const CODEX_MODEL_UNSUPPORTED_RE = /model is not supported when using Codex/i;
// Native Images endpoint, the one Codex CLI uses for reference-image edits.
const CODEX_IMAGES_EDITS_URL = CODEX_RESPONSES_URL.replace(/\/responses$/, "/images/edits");
// GPT Image models the tool call can be pointed at by name (image_generation tool `model`).
const CODEX_TOOL_IMAGE_MODELS = new Set([
  "gpt-image-1.5",
  "gpt-image-2",
  "gpt-image-2.5",
  "gpt-image-2.5-flare",
  "gpt-image-2.5-sunburst",
  "gpt-image-2.6-flare",
  "gpt-image-2.6-sunburst",
]);

function decodeAccountId(idToken: string): string | null {
  try {
    const parts = String(idToken || "").split(".");
    if (parts.length !== 3) return null;
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const pad = (4 - (b64.length % 4)) % 4;
    const payload = JSON.parse(Buffer.from(b64 + "=".repeat(pad), "base64").toString("utf8"));
    return payload?.["https://api.openai.com/auth"]?.chatgpt_account_id || null;
  } catch {
    return null;
  }
}

function toDataUrl(input: unknown): string | null {
  if (!input || typeof input !== "string") return null;
  if (/^data:image\//i.test(input) || /^https?:\/\//i.test(input)) return input;
  return `data:image/png;base64,${input}`;
}

function collectImageRefs(body: Record<string, unknown>): string[] {
  const refs: string[] = [];
  if (Array.isArray(body.images)) body.images.forEach((i: unknown) => { const u = toDataUrl(i); if (u) refs.push(u); });
  const single = toDataUrl(body.image);
  if (single) refs.push(single);
  return refs;
}

function hasImageRefs(body: Record<string, unknown>): boolean {
  return Boolean(body.image || (Array.isArray(body.images) && body.images.length > 0));
}

// Native Codex has been observed returning one auto-sized PNG even when n, size or
// output_format asks for something else. Those requests stay on Responses rather than
// being silently rerouted to a transport that cannot honor their output controls.
function hasNativeOutputControls(model: string, body: Record<string, unknown>): boolean {
  const outputFormat = body.output_format as string | undefined;
  return CODEX_TOOL_IMAGE_MODELS.has(model)
    && (body.n == null || body.n === 1)
    && (!body.size || body.size === "auto")
    && (!outputFormat || outputFormat.toLowerCase() === "png")
    && (!body.background || ["auto", "opaque"].includes(body.background as string))
    && (!body.quality || ["auto", "low", "medium", "high"].includes(body.quality as string))
    && body.output_compression == null;
}

function shouldUseNativeEdit(model: string, body: Record<string, unknown>): boolean {
  return hasImageRefs(body) && hasNativeOutputControls(model, body);
}

// Same shape as Codex CLI's ImageEditRequest.
function buildNativeEditBody(model: string, body: Record<string, unknown>): Record<string, unknown> {
  return {
    model,
    prompt: body.prompt,
    images: collectImageRefs(body).map((image_url) => ({ image_url })),
    n: 1,
    size: "auto",
    quality: (body.quality as string) || "auto",
    background: (body.background as string) || "auto",
  };
}

// Native Images responses are JSON; the stream form wraps the same payload as one `done` event.
function nativeImageSseResponse(result: Record<string, unknown>): Response {
  return new Response(`event: done\ndata: ${JSON.stringify(result)}\n\n`, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

async function parseNativeImageResponse(
  response: Response,
  streamToClient: boolean,
  onRequestSuccess?: () => void | Promise<void>,
): Promise<Record<string, unknown> | { sseResponse: Response }> {
  let payload: Record<string, unknown>;
  try {
    payload = await response.json();
  } catch {
    throw new Error("Codex Images API returned invalid JSON.");
  }
  const data = Array.isArray(payload?.data) ? (payload.data as Array<Record<string, unknown>>) : [];
  if (!data.some((item) => item?.b64_json || item?.url)) {
    const error = (payload?.error as { message?: string } | undefined) || {};
    throw new Error(error.message || "Codex Images API returned no image.");
  }
  const result = { created: payload.created || nowSec(), data };
  if (streamToClient) {
    if (onRequestSuccess) await onRequestSuccess();
    return { sseResponse: nativeImageSseResponse(result) };
  }
  return result;
}

function buildContent(prompt: string, refs: string[], detail: string = CODEX_REF_DETAIL): Array<Record<string, unknown>> {
  const content: Array<Record<string, unknown>> = [];
  refs.forEach((url: string, index: number) => {
    content.push({ type: "input_text", text: `<image name=image${index + 1}>` });
    content.push({ type: "input_image", image_url: url, detail });
    content.push({ type: "input_text", text: "</image>" });
  });
  content.push({ type: "input_text", text: prompt });
  return content;
}

interface CodexCallbacks {
  onProgress?: (info: Record<string, unknown>) => void;
  onPartialImage?: (info: Record<string, unknown>) => void;
}

// Parse Codex SSE stream → final base64 image. Optional callbacks for client streaming.
async function parseStream(response: Response, log?: Record<string, unknown>, callbacks: CodexCallbacks = {}): Promise<string | null> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let imageB64: string | null = null;
  let lastEvent: string | null = null;
  let bytesReceived = 0;
  let lastProgressLogMs = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytesReceived += value?.byteLength || 0;
    buffer += decoder.decode(value, { stream: true });

    let sepIdx;
    while ((sepIdx = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);

      const lines = block.split("\n");
      let eventName: string | null = null;
      let dataStr = "";
      for (const line of lines) {
        if (line.startsWith("event:")) eventName = line.slice(6).trim();
        else if (line.startsWith("data:")) dataStr += line.slice(5).trim();
      }
      if (!eventName) continue;
      if (eventName !== lastEvent) {
        (log as { info?: (...a: unknown[]) => void })?.info?.("IMAGE", `codex progress: ${eventName}`);
        lastEvent = eventName;
      }

      const now = Date.now();
      if (callbacks.onProgress && now - lastProgressLogMs > 200) {
        lastProgressLogMs = now;
        callbacks.onProgress({ stage: eventName, bytesReceived });
      }

      if (eventName === "response.image_generation_call.partial_image" && dataStr) {
        try {
          const data = JSON.parse(dataStr);
          if (callbacks.onPartialImage && data?.partial_image_b64) {
            callbacks.onPartialImage({ b64_json: data.partial_image_b64, index: data.partial_image_index });
          }
        } catch {}
      }

      if (eventName === "response.output_item.done" && dataStr) {
        try {
          const data = JSON.parse(dataStr);
          const item = data?.item;
          if (item?.type === "image_generation_call" && item.result) {
            imageB64 = item.result;
          }
        } catch {}
      }
    }
  }
  return imageB64;
}

// SSE Response that pipes codex progress + partial + done events to client
function buildSseResponse(providerResponse: Response, log?: Record<string, unknown>, onSuccess?: () => void | Promise<void>): Response {
  const stream = new ReadableStream({
    async start(controller) {
      const enc = new TextEncoder();
      const send = (event: string, data: Record<string, unknown>) => {
        controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      try {
        const b64 = await parseStream(providerResponse, log, {
          onProgress: (info: Record<string, unknown>) => send("progress", info),
          onPartialImage: (info: Record<string, unknown>) => send("partial_image", info),
        });
        if (!b64) {
          send("error", { message: "Codex did not return an image. Account may not be entitled (Plus/Pro required)." });
        } else {
          if (onSuccess) await onSuccess();
          send("done", { created: nowSec(), data: [{ b64_json: b64 }] });
        }
      } catch (err: unknown) {
        send("error", { message: (err as Error)?.message || "Stream failed" });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

export default {
  stream: true,
  buildUrl: (model: string, _creds: unknown, body: Record<string, unknown> = {}): string =>
    shouldUseNativeEdit(model, body) ? CODEX_IMAGES_EDITS_URL : CODEX_RESPONSES_URL,
  buildHeaders: (creds: Record<string, unknown>, requestBody?: Record<string, unknown>): Record<string, string> => {
    const accountId = (creds?.providerSpecificData as Record<string, unknown>)?.chatgptAccountId as string || decodeAccountId(creds?.idToken as string);
    const isNativeBody = Boolean(requestBody?.prompt && !requestBody?.input);
    return {
      "accept": isNativeBody ? "application/json" : "text/event-stream, application/json",
      "authorization": `Bearer ${creds?.accessToken || ""}`,
      "chatgpt-account-id": accountId || "",
      "content-type": "application/json",
      "originator": CODEX_ORIGINATOR,
      "session_id": randomUUID(),
      "user-agent": CODEX_USER_AGENT,
      "version": CODEX_VERSION,
      "x-client-request-id": randomUUID(),
    };
  },
  buildBody: (model: string, body: Record<string, unknown>): Record<string, unknown> => {
    if (shouldUseNativeEdit(model, body)) return buildNativeEditBody(model, body);

    const refs = collectImageRefs(body);
    const detail = (body.image_detail as string) || CODEX_REF_DETAIL;
    const imgTool: Record<string, unknown> = { type: "image_generation", output_format: ((body.output_format as string) || "png").toLowerCase() };
    if (CODEX_TOOL_IMAGE_MODELS.has(model)) {
      imgTool.action = refs.length > 0 ? "edit" : "generate";
      imgTool.model = model;
    }
    if (body.size && body.size !== "") imgTool.size = body.size;
    if (body.quality && body.quality !== "") imgTool.quality = body.quality;
    if (body.background && body.background !== "") imgTool.background = body.background;
    return {
      model: CODEX_IMAGES_MAIN_MODEL,
      instructions: "",
      input: [{ type: "message", role: "user", content: buildContent(body.prompt as string, refs, detail) }],
      tools: [imgTool],
      tool_choice: "auto",
      parallel_tool_calls: false,
      prompt_cache_key: randomUUID(),
      stream: true,
      store: false,
      reasoning: null,
    };
  },
  // Only for tool-hosted GPT Image requests: a *-image virtual model was asked for by name.
  buildFallbackBody: (requestBody: Record<string, unknown> | undefined, status: number, errorText: string): Record<string, unknown> | null => {
    const tools = requestBody?.tools as Array<Record<string, unknown>> | undefined;
    const isHostedToolRequest = requestBody?.model === CODEX_IMAGES_MAIN_MODEL && Boolean(tools?.[0]?.model);
    if (status !== 400 || !isHostedToolRequest || !CODEX_MODEL_UNSUPPORTED_RE.test(errorText)) return null;
    return { ...requestBody, model: CODEX_IMAGES_FALLBACK_MAIN_MODEL };
  },
  // Custom: codex parses SSE → either pipe to client or collect b64; native edits return JSON
  async parseResponse(response: Response, { log, streamToClient, onRequestSuccess, requestBody }: Record<string, unknown>) {
    if ((requestBody as Record<string, unknown> | undefined)?.prompt && !(requestBody as Record<string, unknown>)?.input) {
      return parseNativeImageResponse(response, streamToClient as boolean, onRequestSuccess as () => void | Promise<void>);
    }
    if (streamToClient) {
      return { sseResponse: buildSseResponse(response, log as Record<string, unknown>, onRequestSuccess as () => void | Promise<void>) };
    }
    const b64 = await parseStream(response, log as Record<string, unknown>);
    if (!b64) {
      throw new Error("Codex did not return an image. Account may not be entitled (Plus/Pro required).");
    }
    return { created: nowSec(), data: [{ b64_json: b64 }] };
  },
  normalize: (responseBody: Record<string, unknown>): Record<string, unknown> => responseBody,
};
