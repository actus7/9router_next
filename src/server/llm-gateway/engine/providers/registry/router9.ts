// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "router9",
  alias: "r9",
  display: {
    name: "Router9",
    icon: "bolt",
    color: "#4F46E5",
    textIcon: "RO",
    website: "https://router9.com",
    notice: {
      text: "Shared monthly credits.",
      apiKeyUrl: "https://www.router9.com"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.router9.com/v1/chat/completions",
    validateUrl: "https://api.router9.com/v1/models"
  },
  modelsFetcher: {
    url: "https://api.router9.com/v1/models",
    type: "openai"
  }
};
