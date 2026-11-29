// Ported from freellmapi (server/src/providers), 2026-11-28. Executor: engine/executors/moondream.ts
export default {
  id: "moondream",
  alias: "moon",
  display: {
    name: "Moondream",
    icon: "bolt",
    color: "#4338CA",
    textIcon: "MO",
    website: "https://moondream.ai",
    notice: {
      text: "$5 shared monthly credits. Vision model: images must be base64 data URLs; no tools.",
      apiKeyUrl: "https://moondream.ai/c/cloud/api-keys"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.moondream.ai/v1/chat/completions",
    validateUrl: "https://api.moondream.ai/v1/models"
  },
  modelsFetcher: {
    url: "https://api.moondream.ai/v1/models",
    type: "openai"
  }
};
