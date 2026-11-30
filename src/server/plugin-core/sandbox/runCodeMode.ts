import "server-only";

import type { QuickJSContext, QuickJSDeferredPromise } from "quickjs-emscripten-core";

import { describeError, getQuickJsModule } from "./quickjs";

/**
 * Code Mode: the model writes one async function against a catalogue of tools,
 * and this runs it in a fresh QuickJS runtime. The VM has no fetch, no
 * process, no require and no timers — the only way out is `tools.<name>(args)`,
 * which reaches the host's `callTool`. Credentials stay on the host side of
 * that call; nothing the code can read ever held one.
 */

export interface CodeModeCatalogEntry {
  name: string;
  description: string;
  inputSchema: unknown;
  source: string;
}

export interface CodeModeCall {
  name: string;
  ok: boolean;
  ms: number;
}

export interface CodeModeRequest {
  code: string;
  catalog: readonly CodeModeCatalogEntry[];
  callTool: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  /** Epoch ms. Bounds both the VM's own CPU time and every wait on the host. */
  deadline: number;
  maxCalls?: number;
}

export interface CodeModeResult {
  ok: boolean;
  result?: unknown;
  error?: string;
  logs: string[];
  calls: CodeModeCall[];
}

const MEMORY_LIMIT_BYTES = 32 * 1024 * 1024;
const STACK_LIMIT_BYTES = 1024 * 1024;
const MAX_CODE_CHARS = 64 * 1024;
const DEFAULT_MAX_CALLS = 25;
const MAX_CONCURRENT_CALLS = 4;
const MAX_LOG_LINES = 50;
const MAX_LOG_CHARS = 8_000;

/**
 * Accepts what models actually send: a fenced block, an async arrow / function
 * expression, or a bare body with top-level `await` and `return`.
 * ponytail: text heuristic, not a parser; switch to acorn if models trip it.
 */
export function normalizeCode(raw: string): string {
  let code = raw.trim();
  const fence = /^```[\w-]*\s*\n([\s\S]*?)\n?```$/.exec(code);
  if (fence) code = fence[1]!.trim();
  return /^(async\b|\()/.test(code)
    ? `(${code})()`
    : `(async () => {\n${code}\n})()`;
}

function prelude(catalog: readonly CodeModeCatalogEntry[]): string {
  return [
    "const __freeze = (v) => { if (v && typeof v === 'object') { Object.values(v).forEach(__freeze); Object.freeze(v); } return v; };",
    `const catalog = __freeze(${JSON.stringify(catalog)});`,
    "const tools = new Proxy({}, { get(_, name) {",
    "  if (typeof name !== 'string' || name === 'then') return undefined;",
    "  return (args) => __call(name, JSON.stringify(args === undefined ? {} : args)).then(JSON.parse);",
    "} });",
    "const __fmt = (v) => { if (typeof v === 'string') return v; try { return JSON.stringify(v); } catch { return String(v); } };",
    "const __print = (...a) => __log(a.map(__fmt).join(' '));",
    "const console = { log: __print, info: __print, warn: __print, error: __print, debug: __print };",
  ].join("\n");
}

/** Minimal counting semaphore; the VM may fire Promise.all over many tools. */
function limiter(max: number) {
  let active = 0;
  const waiters: Array<() => void> = [];
  return {
    async acquire() {
      if (active < max) {
        active += 1;
        return;
      }
      await new Promise<void>((resolve) => waiters.push(resolve));
    },
    release() {
      const next = waiters.shift();
      if (next) next();
      else active -= 1;
    },
  };
}

function untilDeadline<T>(work: Promise<T>, deadline: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("Code Mode deadline reached")),
      Math.max(0, deadline - Date.now()),
    );
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export async function runCodeMode(request: CodeModeRequest): Promise<CodeModeResult> {
  const logs: string[] = [];
  const calls: CodeModeCall[] = [];
  const fail = (error: string): CodeModeResult => ({ ok: false, error, logs, calls });

  if (!request.code.trim()) return fail("code is required");
  if (request.code.length > MAX_CODE_CHARS) {
    return fail(`code exceeds ${MAX_CODE_CHARS} characters`);
  }

  const QuickJS = await getQuickJsModule();
  const runtime = QuickJS.newRuntime();
  runtime.setMemoryLimit(MEMORY_LIMIT_BYTES);
  runtime.setMaxStackSize(STACK_LIMIT_BYTES);
  runtime.setInterruptHandler(() => Date.now() > request.deadline);
  const context: QuickJSContext = runtime.newContext();

  const maxCalls = request.maxCalls ?? DEFAULT_MAX_CALLS;
  const slots = limiter(MAX_CONCURRENT_CALLS);
  const inFlight = new Set<Promise<void>>();
  const unsettled = new Set<QuickJSDeferredPromise>();
  let closed = false;
  let logChars = 0;

  const settle = (deferred: QuickJSDeferredPromise, value: string | Error) => {
    unsettled.delete(deferred);
    if (closed) return;
    const handle =
      typeof value === "string" ? context.newString(value) : context.newError(value.message);
    if (typeof value === "string") deferred.resolve(handle);
    else deferred.reject(handle);
    handle.dispose();
  };

  context
    .newFunction("__log", (lineHandle) => {
      const line = context.getString(lineHandle);
      if (logs.length >= MAX_LOG_LINES || logChars >= MAX_LOG_CHARS) return;
      const kept = line.slice(0, MAX_LOG_CHARS - logChars);
      logChars += kept.length;
      logs.push(kept);
    })
    .consume((fn) => context.setProp(context.global, "__log", fn));

  context
    .newFunction("__call", (nameHandle, argsHandle) => {
      const name = context.getString(nameHandle);
      const argsJson = context.getString(argsHandle);
      const deferred = context.newPromise();
      unsettled.add(deferred);
      if (calls.length >= maxCalls) {
        settle(deferred, new Error(`Code Mode allows at most ${maxCalls} tool calls per run`));
        return deferred.handle;
      }
      const record: CodeModeCall = { name, ok: false, ms: 0 };
      calls.push(record);
      const task = (async () => {
        await slots.acquire();
        const started = Date.now();
        try {
          const args = JSON.parse(argsJson) as unknown;
          if (!args || typeof args !== "object" || Array.isArray(args)) {
            throw new Error(`tools.${name} takes one object argument`);
          }
          const value = await untilDeadline(
            request.callTool(name, args as Record<string, unknown>),
            request.deadline,
          );
          record.ok = true;
          settle(deferred, JSON.stringify(value ?? null));
        } catch (error) {
          settle(deferred, new Error(errorMessage(error)));
        } finally {
          record.ms = Date.now() - started;
          slots.release();
        }
      })();
      inFlight.add(task);
      void task.finally(() => inFlight.delete(task));
      return deferred.handle;
    })
    .consume((fn) => context.setProp(context.global, "__call", fn));

  try {
    const evaluated = context.evalCode(
      `${prelude(request.catalog)}\n${normalizeCode(request.code)}`,
      "code-mode.js",
    );
    if (evaluated.error) {
      const message = describeError(context.dump(evaluated.error));
      evaluated.error.dispose();
      return fail(message);
    }
    const promise = evaluated.value;
    try {
      for (;;) {
        const jobs = runtime.executePendingJobs();
        if (jobs.error) {
          const message = describeError(context.dump(jobs.error));
          jobs.error.dispose();
          return fail(message);
        }
        const state = context.getPromiseState(promise);
        if (state.type === "fulfilled") {
          const result = context.dump(state.value);
          if (!state.notAPromise) state.value.dispose();
          return { ok: true, result, logs, calls };
        }
        if (state.type === "rejected") {
          const message = describeError(context.dump(state.error));
          state.error.dispose();
          return fail(message);
        }
        if (inFlight.size === 0) return fail("Code returned a promise that never settled");
        if (Date.now() >= request.deadline) return fail("Code Mode deadline reached");
        await Promise.race(inFlight);
      }
    } finally {
      promise.dispose();
    }
  } catch (error) {
    return fail(errorMessage(error) || "Code Mode execution failed");
  } finally {
    // A host call still running past this point must not touch a disposed VM,
    // and a deferred left unsettled would leak its resolvers into dispose().
    for (const deferred of [...unsettled]) settle(deferred, new Error("Code Mode run ended"));
    closed = true;
    context.dispose();
    runtime.dispose();
  }
}
