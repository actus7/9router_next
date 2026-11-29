// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "cheapllm",
  alias: "cheap",
  display: {
    name: "cheapllm.shop",
    icon: "bolt",
    color: "#16A34A",
    textIcon: "CH",
    website: "https://cheapllm.shop",
    notice: {
      text: "Single model (DeepSeek V4.1 Flash), free tier of at least 5k input + 1k output tokens per rolling hour.",
      apiKeyUrl: "https://cheapllm.shop/signup"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://cheapllm.shop/v1/chat/completions",
    validateUrl: "https://cheapllm.shop/v1/models",
    timeoutMs: 180000
  },
  modelsFetcher: {
    url: "https://cheapllm.shop/v1/models",
    type: "openai"
  }
};
