// Embeddings provider adapter registry
import createOpenAIEmbeddingAdapter from "./openai";
import gemini from "./gemini";
import openaiCompatNode from "./openaiCompatNode";
import nomic from "./nomic";
import roboflow from "./roboflow";
import pinecone from "./pinecone";

const OPENAI_COMPAT_PROVIDERS = [
  "openai", "openrouter", "mistral", "voyage-ai", "fireworks",
  "together", "nebius", "github", "nvidia", "jina-ai",
  "vercel-ai-gateway",
];

interface EmbeddingAdapter {
  buildUrl: (model: string, creds: Record<string, unknown>, ctx?: { input?: unknown }) => string;
  buildHeaders: (creds: Record<string, unknown>, ctx?: { input?: unknown }) => Record<string, string>;
  buildBody: (model: string, params: Record<string, unknown>) => Record<string, unknown>;
  normalize: (responseBody: Record<string, unknown>, model: string, opts?: { encoding_format?: unknown }) => Record<string, unknown>;
}

const ADAPTERS: Record<string, EmbeddingAdapter> = {
  ...Object.fromEntries(OPENAI_COMPAT_PROVIDERS.map((id) => [id, createOpenAIEmbeddingAdapter(id)])),
  gemini: gemini as unknown as EmbeddingAdapter,
  google_ai_studio: gemini as unknown as EmbeddingAdapter,
  nomic: nomic as unknown as EmbeddingAdapter,
  roboflow: roboflow as unknown as EmbeddingAdapter,
  pinecone: pinecone as unknown as EmbeddingAdapter,
};

export function getEmbeddingAdapter(provider: string): EmbeddingAdapter | null {
  if (ADAPTERS[provider]) return ADAPTERS[provider];
  if (provider?.startsWith?.("openai-compatible-") || provider?.startsWith?.("custom-embedding-")) {
    return openaiCompatNode as unknown as EmbeddingAdapter;
  }
  return null;
}
