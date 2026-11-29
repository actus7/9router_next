import { DefaultExecutor } from "./default";
import { proxyAwareFetch } from "../utils/proxyFetch";
import type { Credentials } from "../services/types";

/**
 * JamAI Base (ported from freellmapi, 2026-11-28): OpenAI-compatible chat, but
 * one credential is two values — a project id and a personal access token —
 * stored together as `proj_…:jamai_pat_…`. The PAT is the bearer token, the
 * project goes in `X-PROJECT-ID`. Neither ever goes in a URL.
 *
 * JamAI's error bodies can echo `request_headers`, credentials included, so
 * no upstream error text is ever passed on.
 */
const JAMAI_BASE_URL = "https://api.jamaibase.com/api/v1";
const CREDENTIAL = /^(proj_[A-Za-z0-9_-]+):(jamai_pat_[A-Za-z0-9_-]+)$/;

export function jamaiHeaders(credential: string): Record<string, string> | null {
  const match = CREDENTIAL.exec(credential.trim());
  return match ? { Authorization: `Bearer ${match[2]}`, "X-PROJECT-ID": match[1] } : null;
}

/** Key check for the providers page: the roster is keyed per project. */
export async function validateJamaiKey(credential: string): Promise<{ ok: boolean; error: string | null }> {
  const headers = jamaiHeaders(credential);
  if (!headers) return { ok: false, error: "JamAI needs the project ID and the PAT as proj_…:jamai_pat_…" };
  const res = await proxyAwareFetch(`${JAMAI_BASE_URL}/models`, { headers, redirect: "error", signal: AbortSignal.timeout(10_000) }, null);
  void res.body?.cancel().catch(() => {});
  if (res.status === 401 || res.status === 403) return { ok: false, error: "JamAI rejected the PAT or its access to this project" };
  return { ok: res.ok, error: res.ok ? null : `JamAI answered HTTP ${res.status}` };
}

export class JamaiExecutor extends DefaultExecutor {
  constructor() {
    super("jamai");
  }

  buildHeaders(credentials: Credentials, stream = true) {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    Object.assign(headers, jamaiHeaders(String(credentials.apiKey ?? "")) ?? {});
    if (stream) headers.Accept = "text/event-stream";
    return headers;
  }

  parseError(response: Response, _bodyText: string) {
    return { status: response.status, message: `JamAI API error (HTTP ${response.status})` };
  }
}
