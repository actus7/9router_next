// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "inferbase",
  alias: "infb",
  display: {
    name: "Inferbase",
    icon: "bolt",
    color: "#3B82F6",
    textIcon: "IN",
    website: "https://inferbase.ai",
    notice: {
      text: "Free managed chat with shared monthly request and daily usage allowances; a $0 balance is valid on Free.",
      apiKeyUrl: "https://inferbase.ai"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.inferbase.ai/v1/chat/completions",
    validateUrl: "https://api.inferbase.ai/api/v1/inference/credits"
  },
  modelsFetcher: {
    url: "https://api.inferbase.ai/v1/models",
    type: "openai"
  }
};
