import { DefaultExecutor } from "./default";
import { proxyAwareFetch } from "../utils/proxyFetch";
import type { ExecuteArgs } from "./base";

/**
 * Sail Research (ported from freellmapi, 2026-11-28): the OpenAI Responses API,
 * but every request runs in the background. Sail rejects `background: true`
 * with the `asap` window (400 unsupported_asap_request), so requests go out on
 * the flex window, are polled until they settle, and the finished response is
 * handed back — as JSON, or as the Responses SSE events the openai-responses
 * translator reads, synthesized from the final object.
 *
 * The poll is bounded by the gateway's own route budget, not Sail's window: a
 * response still queued at the deadline fails here and the combo moves on.
 */
const POLL_INTERVAL_MS = 1_000;
const POLL_DEADLINE_MS = 240_000;
const REQUEST_TIMEOUT_MS = 30_000;
const PENDING = new Set(["queued", "in_progress"]);

type Item = { type?: string; call_id?: string; name?: string; arguments?: string; content?: Array<{ type?: string; text?: string }> };
type SailResponse = { id?: string; status?: string; output?: Item[]; error?: { message?: string } | null; [key: string]: unknown };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error("aborted"));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason ?? new Error("aborted")); }, { once: true });
  });

/** The Responses stream events the translator turns into chat chunks. */
export function sailEventsFromResponse(final: SailResponse): string {
  const events: Array<Record<string, unknown>> = [{ type: "response.created", response: { ...final, output: [] } }];
  for (const item of final.output ?? []) {
    if (item.type === "message") {
      const text = (item.content ?? []).filter((c) => c.type === "output_text" && typeof c.text === "string").map((c) => c.text).join("");
      if (text) events.push({ type: "response.output_text.delta", delta: text });
    } else if (item.type === "function_call") {
      events.push({ type: "response.output_item.added", item: { ...item, arguments: "" } });
      if (item.arguments) events.push({ type: "response.function_call_arguments.delta", delta: item.arguments });
      events.push({ type: "response.output_item.done", item });
    }
  }
  events.push({ type: "response.completed", response: final });
  return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
}

export class SailExecutor extends DefaultExecutor {
  constructor() {
    super("sail");
  }

  async execute({ model, body, stream, credentials, signal }: ExecuteArgs) {
    const url = this.buildUrl(model, false, 0, credentials);
    const headers = this.buildHeaders(credentials, false);
    const transformedBody: Record<string, unknown> = { ...this.transformRequest(model, body, false, credentials), background: true };
    delete transformedBody.stream;
    delete transformedBody.stream_options;
    transformedBody.metadata = { ...(transformedBody.metadata as Record<string, unknown> | undefined), completion_window: "flex" };
    const done = (response: Response) => ({ response, url, headers, transformedBody });
    const timeout = () => (signal ? AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]) : AbortSignal.timeout(REQUEST_TIMEOUT_MS));

    const submit = await proxyAwareFetch(url, { method: "POST", headers, body: JSON.stringify(transformedBody), signal: timeout() }, null);
    if (!submit.ok) return done(submit);
    let current = (await submit.json()) as SailResponse;
    const responseId = current.id;
    if (!responseId) return done(json({ error: { message: "Sail returned no response id" } }, 502));

    const deadline = Date.now() + POLL_DEADLINE_MS;
    while (PENDING.has(current.status ?? "")) {
      if (Date.now() >= deadline) {
        return done(json({ error: { message: `Sail response ${current.id} still ${current.status} after ${POLL_DEADLINE_MS / 1000}s` } }, 504));
      }
      await sleep(POLL_INTERVAL_MS, signal);
      const poll = await proxyAwareFetch(`${url}/${encodeURIComponent(responseId)}`, { method: "GET", headers, signal: timeout() }, null);
      if (!poll.ok) return done(poll);
      current = (await poll.json()) as SailResponse;
    }

    if (current.status !== "completed" && current.status !== "incomplete") {
      return done(json({ error: { message: `Sail response ${current.id} ${current.error?.message ?? current.status ?? "has no status"}` } }, 502));
    }
    if (!stream) return done(json(current));
    return done(new Response(sailEventsFromResponse(current), { status: 200, headers: { "content-type": "text/event-stream" } }));
  }
}
