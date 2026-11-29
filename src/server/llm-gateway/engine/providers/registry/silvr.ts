// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "silvr",
  alias: "silvr",
  display: {
    name: "SilvR AI",
    icon: "bolt",
    color: "#64748B",
    textIcon: "SI",
    website: "https://silvrai.net",
    notice: {
      text: "$3.50/day shared across the catalog, not per model.",
      apiKeyUrl: "https://dashboard.silvrai.net"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.silvrai.net/v1/chat/completions",
    validateUrl: "https://api.silvrai.net/v1/models"
  },
  modelsFetcher: {
    url: "https://api.silvrai.net/v1/models",
    type: "openai"
  }
};
