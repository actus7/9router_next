// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "waterfall",
  alias: "wfall",
  display: {
    name: "Waterfall",
    icon: "bolt",
    color: "#0D9488",
    textIcon: "WA",
    website: "https://getwaterfall.org",
    notice: {
      text: "Community free models (-free suffix). Upstream outages arrive as 503.",
      apiKeyUrl: "https://getwaterfall.org"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.getwaterfall.org/v1/chat/completions",
    validateUrl: "https://api.getwaterfall.org/v1/models"
  },
  modelsFetcher: {
    url: "https://api.getwaterfall.org/v1/models",
    type: "openai"
  }
};
