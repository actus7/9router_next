// Ported from freellmapi (server/src/providers), 2026-11-28. Executor: engine/executors/novai.ts
export default {
  id: "novai",
  alias: "novai",
  display: {
    name: "NovAI",
    icon: "bolt",
    color: "#65A30D",
    textIcon: "NO",
    website: "https://aiapi-pro.com",
    notice: {
      text: "Daily free chat and video quota on GLM flash routes.",
      apiKeyUrl: "https://aiapi-pro.com"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://aiapi-pro.com/v1/chat/completions",
    validateUrl: "https://aiapi-pro.com/v1/models"
  },
  modelsFetcher: {
    url: "https://aiapi-pro.com/v1/models",
    type: "openai"
  }
};
