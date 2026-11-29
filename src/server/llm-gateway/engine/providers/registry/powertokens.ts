// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "powertokens",
  alias: "ptok",
  display: {
    name: "PowerTokens",
    icon: "bolt",
    color: "#F97316",
    textIcon: "PO",
    website: "https://www.powertokens.ai",
    notice: {
      text: "Free model: glm-4.7-flash at $0.",
      apiKeyUrl: "https://www.powertokens.ai"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.powertokens.ai/v1/chat/completions",
    validateUrl: "https://api.powertokens.ai/v1/models"
  },
  modelsFetcher: {
    url: "https://api.powertokens.ai/v1/models",
    type: "openai"
  }
};
