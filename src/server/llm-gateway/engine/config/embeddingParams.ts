// Extra request params an embedding model can declare (registry modelOverrides params).
//
// NVIDIA's asymmetric embedding models REQUIRE `input_type`: the upstream answers
// HTTP 400 ("'input_type' parameter is required for asymmetric models") when it is
// missing. Symmetric models (e.g. nvidia/nvclip) declare no params and must not
// receive one.

export const INPUT_TYPE_PARAM = "input_type";

// The only accepted values. A wrong one silently degrades retrieval accuracy and an
// unknown one is rejected upstream, so anything else falls back to the default.
export const INPUT_TYPE_VALUES: readonly string[] = ["query", "passage"];

// "query" matches the common read-time usage; callers indexing passages send "passage".
export const DEFAULT_INPUT_TYPE = "query";

/**
 * The `input_type` an embedding request should carry.
 *
 * @param declaredParams Params the model declares; null/undefined when none.
 * @param clientValue Raw client value (untrusted).
 * @returns The value to send, or null when the model takes no such param.
 */
export function resolveInputType(declaredParams: readonly string[] | undefined, clientValue: unknown): string | null {
  if (!declaredParams?.includes(INPUT_TYPE_PARAM)) return null;
  const raw = typeof clientValue === "string" ? clientValue.trim().toLowerCase() : "";
  return INPUT_TYPE_VALUES.includes(raw) ? raw : DEFAULT_INPUT_TYPE;
}
