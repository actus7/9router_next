// Ported from freellmapi, 2026-11-28.
export default {
  id: "pinecone",
  alias: "pinecone",
  display: {
    name: "Pinecone",
    icon: "data_array",
    color: "#1C17FF",
    textIcon: "PC",
    website: "https://www.pinecone.io",
    notice: {
      text: "Inference embeddings: 5M tokens/month per model on the free Starter plan.",
      apiKeyUrl: "https://app.pinecone.io"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: null,
  models: [
    {
      id: "llama-text-embed-v2",
      name: "Llama Text Embed v2",
      kind: "embedding"
    },
    {
      id: "multilingual-e5-large",
      name: "Multilingual E5 Large",
      kind: "embedding"
    }
  ],
  serviceKinds: [
    "embedding"
  ],
  embeddingConfig: {
    baseUrl: "https://api.pinecone.io/embed"
  }
};
