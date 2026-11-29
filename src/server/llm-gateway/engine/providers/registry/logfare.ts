// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "logfare",
  alias: "logf",
  display: {
    name: "Logfare",
    icon: "bolt",
    color: "#10B981",
    textIcon: "LO",
    website: "https://logfare.ai",
    notice: {
      text: "Fair-use free models; premium routes answer 403.",
      apiKeyUrl: "https://logfare.ai"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://logfare.ai/v1/chat/completions",
    validateUrl: "https://logfare.ai/v1/models"
  },
  modelsFetcher: {
    url: "https://logfare.ai/v1/models",
    type: "openai"
  }
};
