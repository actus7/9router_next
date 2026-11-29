// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "nabh",
  alias: "nabh",
  display: {
    name: "nabh.cloud",
    icon: "bolt",
    color: "#DC2626",
    textIcon: "NA",
    website: "https://nabh.cloud",
    notice: {
      text: "50 shared monthly credits on free-plan routes; /models also lists paid-plan models.",
      apiKeyUrl: "https://app.nabh.cloud"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.nabh.cloud/v1/chat/completions",
    validateUrl: "https://api.nabh.cloud/v1/models"
  },
  modelsFetcher: {
    url: "https://api.nabh.cloud/v1/models",
    type: "openai"
  }
};
