/**
 * Live Claude Code CLI version for the `claude-cli/x.y.z` fingerprint.
 * Anthropic gates new models on a minimum CLI version
 * (`claude_code_version_too_old`), so a hardcoded version goes stale with every
 * launch. The latest published `@anthropic-ai/claude-code` is read from npm,
 * cached, and never goes below the floor. `CLAUDE_CLI_VERSION` pins a version
 * and disables the lookup. Ported from decolua/9router (43bc940).
 */

const NPM_URL = "https://registry.npmjs.org/@anthropic-ai/claude-code/latest";
const TTL_MS = 6 * 60 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 3000;
const VERSION_RE = /^\d+\.\d+\.\d+$/;

/** Floor: what is sent before npm answers, and the least ever sent. */
export const CLAUDE_CLI_FLOOR = "2.1.322";

let current: string | null = null;
let nextCheckAt = 0;
let inflight: Promise<void> | null = null;

type FetchImpl = (url: string, init: RequestInit) => Promise<Response>;

function cmp(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

function pinned(): string | null {
  const value = process.env.CLAUDE_CLI_VERSION?.trim() || "";
  return VERSION_RE.test(value) ? value : null;
}

export function getClaudeCliVersion(): string {
  return pinned() ?? (current && cmp(current, CLAUDE_CLI_FLOOR) > 0 ? current : CLAUDE_CLI_FLOOR);
}

async function lookup(fetchImpl: FetchImpl): Promise<void> {
  try {
    const res = await fetchImpl(NPM_URL, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`npm ${res.status}`);
    const version = ((await res.json()) as { version?: unknown })?.version;
    if (typeof version !== "string" || !VERSION_RE.test(version)) throw new Error("bad version");
    current = version;
    nextCheckAt = Date.now() + TTL_MS;
  } catch {
    nextCheckAt = Date.now() + RETRY_MS;
  } finally {
    inflight = null;
  }
}

/** Refresh when stale; awaits at most TIMEOUT_MS and a failure keeps the last known value. */
export async function ensureClaudeCliVersion(fetchImpl: FetchImpl): Promise<string> {
  if (pinned() || Date.now() < nextCheckAt) return getClaudeCliVersion();
  inflight ??= lookup(fetchImpl);
  await inflight;
  return getClaudeCliVersion();
}

const UA_RE = /claude-cli\/\d+\.\d+\.\d+/g;
const UA_PROBE = /claude-cli\/\d/;

type HeaderInput = HeadersInit | undefined;

function headerValues(headers: HeaderInput): unknown[] {
  if (!headers) return [];
  if (headers instanceof Headers) return [...headers.values()];
  if (Array.isArray(headers)) return headers.map((h) => h[1]);
  return Object.values(headers);
}

export function hasClaudeCliHeader(headers: HeaderInput): boolean {
  return headerValues(headers).some((v) => typeof v === "string" && UA_PROBE.test(v));
}

/** Rewrite every `claude-cli/x.y.z` in header values to the live version. */
export function applyClaudeCliVersion<T extends HeaderInput>(headers: T): T {
  if (!headers) return headers;
  const v = getClaudeCliVersion();
  const fix = (val: string) => val.replace(UA_RE, `claude-cli/${v}`);
  if (headers instanceof Headers) {
    const out = new Headers(headers);
    for (const [k, val] of headers.entries()) out.set(k, fix(val));
    return out as T;
  }
  if (Array.isArray(headers)) return headers.map(([k, val]) => [k, fix(val)]) as T;
  return Object.fromEntries(Object.entries(headers).map(([k, val]) => [k, typeof val === "string" ? fix(val) : val])) as T;
}
