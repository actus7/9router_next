import { z } from "zod";

// `POST /v1/completions`, the legacy text-completion surface editor ghost-text
// clients (Continue autocomplete, older SDKs) still call with prompt/suffix.
// The gateway has no text-completion models, so — like freellmapi — the prompt
// (and the suffix, for fill-in-the-middle) becomes an autocomplete instruction
// for a chat model, and the answer goes back in the `text_completion` shape.

const stop = z.union([z.string(), z.array(z.string()).max(4)]);
const legacyBody = z.object({
  model: z.string().min(1),
  prompt: z.union([z.string(), z.array(z.string()).length(1)]),
  suffix: z.string().optional(),
  max_tokens: z.number().int().positive().optional(),
  temperature: z.number().min(0).max(2).optional(),
  top_p: z.number().min(0).max(1).optional(),
  stop: stop.optional(),
  stream: z.boolean().optional(),
  stream_options: z.record(z.string(), z.unknown()).optional(),
  presence_penalty: z.number().optional(),
  frequency_penalty: z.number().optional(),
  seed: z.number().int().optional(),
  user: z.string().optional(),
});

type LegacyBody = z.infer<typeof legacyBody>;
type ChatChoice = { index?: number; message?: { content?: unknown }; delta?: { content?: unknown }; finish_reason?: unknown };
type ChatPayload = { id?: string; created?: number; model?: string; choices?: ChatChoice[]; usage?: unknown };

const AUTOCOMPLETE_SYSTEM = [
  "You are a code autocomplete engine.",
  "Complete at the cursor and return only the text to insert.",
  "Do not include markdown fences, explanations, or repeat surrounding code.",
].join(" ");

export function legacyToChatBody(body: LegacyBody): Record<string, unknown> {
  const prompt = Array.isArray(body.prompt) ? body.prompt[0] : body.prompt;
  const user = body.suffix
    ? `Prefix before cursor:\n${prompt}\n\nSuffix after cursor:\n${body.suffix}\n\nCompletion to insert:`
    : `Prefix before cursor:\n${prompt}\n\nCompletion to insert:`;
  const { prompt: _prompt, suffix: _suffix, ...rest } = body;
  return { ...rest, messages: [{ role: "system", content: AUTOCOMPLETE_SYSTEM }, { role: "user", content: user }] };
}

const completionId = (id: unknown) => (typeof id === "string" && id ? (id.startsWith("cmpl-") ? id : `cmpl-${id}`) : `cmpl-${Date.now()}`);
const textOf = (value: unknown) => (typeof value === "string" ? value : "");

export function chatToLegacy(chat: ChatPayload, stream: boolean): Record<string, unknown> {
  return {
    id: completionId(chat.id),
    object: "text_completion",
    created: chat.created ?? Math.floor(Date.now() / 1000),
    model: chat.model,
    choices: (chat.choices ?? []).map((c) => ({
      text: textOf(stream ? c.delta?.content : c.message?.content),
      index: c.index ?? 0,
      logprobs: null,
      finish_reason: c.finish_reason ?? null,
    })),
    ...(chat.usage ? { usage: chat.usage } : {}),
  };
}

function legacySseStream(): TransformStream<Uint8Array, Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  const rewrite = (line: string): string => {
    if (!line.startsWith("data:")) return line;
    const payload = line.slice(5).trim();
    if (payload === "[DONE]") return line;
    try {
      return `data: ${JSON.stringify(chatToLegacy(JSON.parse(payload) as ChatPayload, true))}`;
    } catch {
      return line;
    }
  };
  return new TransformStream({
    transform(bytes, controller) {
      buffer += decoder.decode(bytes, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      if (lines.length) controller.enqueue(encoder.encode(lines.map(rewrite).join("\n") + "\n"));
    },
    flush(controller) {
      if (buffer) controller.enqueue(encoder.encode(rewrite(buffer)));
    },
  });
}

const invalid = (message: string) =>
  new Response(JSON.stringify({ error: { message, type: "invalid_request_error" } }), { status: 400, headers: { "content-type": "application/json" } });

/** Runs a legacy completion through `chat`, the gateway's own chat handler, and reshapes the answer. */
export async function handleLegacyCompletions(request: Request, chat: (request: Request) => Promise<Response>): Promise<Response> {
  const parsed = legacyBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return invalid(`Invalid completion request: ${parsed.error.issues.map((i) => `${i.path.join(".") || "body"} ${i.message}`).join("; ")}`);
  }
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  const response = await chat(new Request(request.url, { method: "POST", headers, body: JSON.stringify(legacyToChatBody(parsed.data)), signal: request.signal }));
  if (!response.ok || !response.body) return response;
  const outHeaders = new Headers(response.headers);
  outHeaders.delete("content-length");
  if (/text\/event-stream/i.test(response.headers.get("content-type") ?? "")) {
    return new Response(response.body.pipeThrough(legacySseStream()), { status: response.status, headers: outHeaders });
  }
  const chatJson = (await response.json()) as ChatPayload;
  return new Response(JSON.stringify(chatToLegacy(chatJson, false)), { status: response.status, headers: outHeaders });
}
