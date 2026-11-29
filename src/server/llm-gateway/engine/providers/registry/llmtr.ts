// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "llmtr",
  alias: "llmtr",
  display: {
    name: "LLMTR",
    icon: "bolt",
    color: "#8B5CF6",
    textIcon: "LL",
    website: "https://llmtr.com",
    notice: {
      text: "Daily quotas on free models (-free suffix). The roster also lists paid models.",
      apiKeyUrl: "https://llmtr.com"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://llmtr.com/v1/chat/completions",
    validateUrl: "https://llmtr.com/v1/models"
  },
  modelsFetcher: {
    url: "https://llmtr.com/v1/models",
    type: "openai"
  }
};
