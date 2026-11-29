// Pinecone Inference embeddings — POST /embed with an `Api-Key` header and a
// pinned API version; inputs are objects, vectors come back as `data[].values`.
// Free Starter plan: 5M tokens/month per model (llama-text-embed-v2,
// multilingual-e5-large, both 1024 dims). Ported from freellmapi's catalog.

const BASE_URL = "https://api.pinecone.io/embed";
const API_VERSION = "2025-04";

export default {
  buildUrl: () => BASE_URL,
  buildHeaders: (creds: Record<string, unknown>) => ({
    "Content-Type": "application/json",
    "Api-Key": String(creds.apiKey ?? ""),
    "X-Pinecone-API-Version": API_VERSION,
  }),
  buildBody: (model: string, { input }: { input: unknown }) => ({
    model,
    parameters: { input_type: "passage", truncate: "END" },
    inputs: (Array.isArray(input) ? input : [input]).map((text) => ({ text: String(text) })),
  }),
  normalize: (responseBody: Record<string, unknown>, model: string) => {
    const rows = responseBody.data;
    if (!Array.isArray(rows) || rows.some((r) => !Array.isArray((r as { values?: unknown })?.values))) {
      throw new Error("Pinecone returned malformed embeddings");
    }
    const data = (rows as Array<{ values: number[] }>).map((r, index) => ({ object: "embedding", index, embedding: r.values }));
    const tokens = Number((responseBody.usage as { total_tokens?: unknown } | undefined)?.total_tokens) || 0;
    return { object: "list", data, model, usage: { prompt_tokens: tokens, completion_tokens: 0, total_tokens: tokens } };
  },
};
