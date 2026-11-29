export default {
  id: "nvidia",
  priority: 20,
  hasFree: true,
  alias: "nvidia",
  display: {
    name: "NVIDIA NIM",
    icon: "developer_board",
    color: "#76B900",
    textIcon: "NV",
    website: "https://developer.nvidia.com/nim",
    notice: {
      text: "Free access for NVIDIA Developer Program members (prototyping & testing).",
      apiKeyUrl: "https://build.nvidia.com/settings/api-keys",
    },
  },
  category: "freeTier",
  authType: "apikey",
  authModes: ["apikey"],
  transport: {
    baseUrl: "https://integrate.api.nvidia.com/v1/chat/completions",
    validateUrl: "https://integrate.api.nvidia.com/v1/models",
    // NIM rejects client_metadata with HTTP 400.
    quirks: {
      dropClientMetadata: true,
    },
  },
    modelOverrides: {
    "nvidia/nemotron-3.5-embed-8b": { "params": ["input_type"], "kind": "embedding" },
    "nvidia/nemotron-3.5-embed-1b": { "params": ["input_type"], "kind": "embedding" },
    "nvidia/nemotron-3-embed-1b": { "params": ["input_type"], "kind": "embedding" },
    "nvidia/nv-embedqa-mistral-7b-v2": { "params": ["input_type"], "kind": "embedding" },
    "nvidia/embed-qa-4": { "params": ["input_type"], "kind": "embedding" },
    "nvidia/llama-3.2-nemoretriever-1b-vlm-embed-v1": { "params": ["input_type"], "kind": "embedding" },
    "nvidia/llama-3.2-nv-embedqa-1b-v1": { "params": ["input_type"], "kind": "embedding" },
    "nvidia/nvclip": { "kind": "embedding" },
    "nvidia/parakeet-ctc-1.1b-asr": { "params": ["language"], "kind": "stt" },
    "fastpitch": { "kind": "tts" },
    "tacotron2": { "kind": "tts" },
  },
  serviceKinds: ["llm","tts","embedding"],
  ttsConfig: {
    baseUrl: "https://integrate.api.nvidia.com/v1/audio/speech",
    authType: "apikey",
    authHeader: "bearer",
    format: "nvidia-tts",
  },
  embeddingConfig: { baseUrl: "https://integrate.api.nvidia.com/v1/embeddings", authType: "apikey", authHeader: "bearer" },
};
