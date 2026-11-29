import { DefaultExecutor } from "./default";
import type { ExecuteArgs } from "./base";
import type { Credentials } from "../services/types";

/**
 * Moondream (ported from freellmapi, 2026-11-28): a hosted vision model on an
 * OpenAI-shaped /chat/completions with a narrower contract — no tools, no
 * stop sequences, no structured output, `max_completion_tokens` instead of
 * `max_tokens`, and images only as base64 data URLs. Remote image URLs are
 * refused rather than downloaded here (SSRF); the combo moves on to a model
 * that can fetch them. A refusal is a 422 so it reads as "this provider cannot
 * serve this request", never as a broken account.
 */
const DATA_URL = /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/]+={0,2}$/i;

type Part = { type?: string; text?: unknown; image_url?: { url?: unknown } };
type Message = { role?: string; content?: unknown; tool_calls?: unknown[] };

/** Returns why Moondream cannot serve this body, or null when it can. */
export function moondreamUnsupported(body: Record<string, unknown>): string | null {
  if (Array.isArray(body.tools) && body.tools.length) return "does not support tool calling";
  if (body.response_format) return "does not support structured output";
  for (const message of (body.messages as Message[] | undefined) ?? []) {
    if (message.role === "tool" || message.tool_calls?.length) return "does not support tool history";
    if (!Array.isArray(message.content)) continue;
    for (const part of message.content as Part[]) {
      if (part.type === "image_url" && !(typeof part.image_url?.url === "string" && DATA_URL.test(part.image_url.url))) {
        return "requires base64 image data URLs, not remote URLs";
      }
    }
  }
  return null;
}

export class MoondreamExecutor extends DefaultExecutor {
  constructor() {
    super("moondream");
  }

  transformRequest(model: string, body: Record<string, unknown>, stream: boolean, credentials: Credentials) {
    const out: Record<string, unknown> = { ...super.transformRequest(model, body, stream, credentials) };
    if (out.max_tokens !== undefined && out.max_completion_tokens === undefined) out.max_completion_tokens = out.max_tokens;
    for (const key of ["max_tokens", "stop", "tool_choice", "tools", "parallel_tool_calls"]) delete out[key];
    return out;
  }

  async execute(args: ExecuteArgs) {
    const reason = moondreamUnsupported(args.body);
    if (!reason) return super.execute(args);
    const message = `Moondream ${reason}`;
    return {
      response: new Response(JSON.stringify({ error: { message, type: "invalid_request_error", code: "unsupported_by_provider" } }), {
        status: 422,
        headers: { "content-type": "application/json" },
      }),
      url: "",
      headers: {},
      transformedBody: args.body,
    };
  }
}
