// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "plugsky",
  alias: "plug",
  display: {
    name: "Plugsky",
    icon: "bolt",
    color: "#06B6D4",
    textIcon: "PL",
    website: "https://plugsky.com",
    notice: {
      text: "Permanent free chat aliases (plugsky-micro, plugsky-lite). The roster also has paid and 7-day trial models.",
      apiKeyUrl: "https://plugsky.com/dashboard"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://plugsky.com/v1/chat/completions",
    validateUrl: "https://plugsky.com/v1/plugsky/usage"
  },
  modelsFetcher: {
    url: "https://plugsky.com/v1/models",
    type: "openai"
  }
};
