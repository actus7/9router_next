import { HTTP_STATUS } from "../config/runtimeConfig";
import { GEMINI_ROLE } from "../translator/schema/roles";

// Antigravity refuses some requests (a system prompt carrying fingerprinted third-party agent
// text) with a bare gRPC RESOURCE_EXHAUSTED: this generic message and no details. Real quota
// errors carry reset info. The bare form repeats for the same body every time, so it is
// request-scoped: retrying, refreshing quota or locking the account cannot help.
const ANTIGRAVITY_BARE_EXHAUSTED_MESSAGE = /^Resource has been exhausted \(e\.g\. check quota\)\.?$/;

export const ANTIGRAVITY_PROMPT_REJECTED_MESSAGE =
  "Antigravity rejected this request (upstream 429 RESOURCE_EXHAUSTED with no quota details, so this is not your quota). " +
  "Antigravity refuses system prompts that carry certain third-party agent text. 9router rewrites the known strings " +
  "(ANTIGRAVITY_PROMPT_REWRITES) and retries a refused prompt once with the system text moved into the first user turn, " +
  "but this request was still refused.";

export function isAntigravityPromptRejection(status: number, bodyText: string): boolean {
  if (status !== HTTP_STATUS.RATE_LIMITED || !bodyText) return false;
  let err: { status?: unknown; message?: unknown; details?: unknown } | undefined;
  try {
    err = (JSON.parse(bodyText) as { error?: typeof err })?.error;
  } catch {
    return false;
  }
  if (err?.status !== "RESOURCE_EXHAUSTED") return false;
  if (!ANTIGRAVITY_BARE_EXHAUSTED_MESSAGE.test(String(err.message ?? "").trim())) return false;
  return !(Array.isArray(err.details) && err.details.length > 0);
}

// Cached read per response. The DNS-bypass path in proxyAwareFetch returns a plain object without
// clone(), and its text() drains the socket, so every reader must share one read.
const bodyOnce = new WeakMap<object, Promise<string>>();

type ReadableBody = { text: () => Promise<string>; json: () => Promise<unknown> };

export function readBodyOnce(response: Response): Promise<string> {
  const cached = bodyOnce.get(response);
  if (cached) return cached;

  const canClone = typeof response.clone === "function";
  // Bound before the override below: the override must not be the function that reads the body.
  const originalText = response.text?.bind(response);
  const read = canClone ? () => response.clone().text() : () => (originalText ? originalText() : Promise.resolve(""));
  const pending = Promise.resolve()
    .then(read)
    .then((text) => (typeof text === "string" ? text : ""), () => "");
  bodyOnce.set(response, pending);

  if (!canClone) {
    // The original body is drained now: later readers are served from this read.
    const target = response as unknown as ReadableBody;
    target.text = () => pending;
    target.json = async () => JSON.parse(await pending);
  }
  return pending;
}

// Antigravity fingerprints systemInstruction only: the same text in a user turn passes (probed
// live). Returns a copy of the envelope with the system parts moved to the front of the first
// user turn, or null when there is no system text to move.
export function moveSystemInstructionToContents(body: Record<string, unknown>): Record<string, unknown> | null {
  const request = (body?.request ?? {}) as Record<string, unknown>;
  const systemInstruction = request.systemInstruction as { parts?: Array<{ text?: unknown }> } | undefined;
  const parts = (systemInstruction?.parts ?? []).filter(
    (part) => typeof part?.text === "string" && part.text.trim() !== "",
  );
  if (parts.length === 0) return null;

  const { systemInstruction: _moved, ...rest } = request;
  const contents = (request.contents ?? []) as unknown[];
  return {
    ...body,
    request: { ...rest, contents: [{ role: GEMINI_ROLE.USER, parts }, ...contents] },
  };
}
