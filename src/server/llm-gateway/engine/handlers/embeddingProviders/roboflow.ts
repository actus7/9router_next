// Roboflow CLIP text embeddings — POST {id, model_id, clip_version_id, text}; the checkpoint must answer with its native dimensions.
import { randomUUID } from "node:crypto";
import { bearerAuth } from "./_base";

const CLIP_DIMENSIONS: Record<string, number> = {
  "clip/ViT-B-16": 512,
  "clip/ViT-B-32": 512,
  "clip/ViT-L-14": 768,
  "clip/RN50": 1024,
};

const BASE_URL = "https://serverless.roboflow.com/clip/embed_text";

export default {
  buildUrl: () => BASE_URL,
  buildHeaders: (creds: Record<string, unknown>) => ({ "Content-Type": "application/json", ...bearerAuth(creds) }),
  buildBody: (model: string, { input }: { input: unknown }) => ({
    id: randomUUID(),
    model_id: model,
    clip_version_id: model.slice("clip/".length),
    text: Array.isArray(input) ? input.map(String) : [String(input)],
  }),
  normalize: (responseBody: Record<string, unknown>, model: string) => {
    const expected = CLIP_DIMENSIONS[model];
    const resolved = (responseBody.resolved_model as Record<string, unknown> | undefined)?.model_id;
    const vectors = responseBody.embeddings;
    if (!expected || resolved !== model || !Array.isArray(vectors)
      || vectors.some(v => !Array.isArray(v) || v.length !== expected || !v.every(Number.isFinite))) {
      throw new Error("Roboflow returned different or malformed CLIP embeddings");
    }
    const data = (vectors as number[][]).map((embedding, index) => ({ object: "embedding", index, embedding }));
    // ponytail: usage not reported by Roboflow; zero tokens.
    return { object: "list", data, model, usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } };
  },
};
