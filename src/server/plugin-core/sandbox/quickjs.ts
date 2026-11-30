import "server-only";

import variant from "@jitl/quickjs-singlefile-cjs-release-sync";
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";

let quickJsModulePromise: ReturnType<typeof newQuickJSWASMModuleFromVariant> | null =
  null;

/** One WASM module per process; every evaluation gets its own runtime. */
export async function getQuickJsModule() {
  if (!quickJsModulePromise) {
    quickJsModulePromise = newQuickJSWASMModuleFromVariant(variant);
  }
  return quickJsModulePromise;
}

/** QuickJS dumps a thrown Error to a plain object; String() on it loses the message. */
export function describeError(dumped: unknown): string {
  if (typeof dumped === "string") return dumped;
  if (dumped && typeof dumped === "object") {
    const message = (dumped as { message?: unknown }).message;
    if (typeof message === "string" && message) return message;
  }
  return String(dumped);
}
