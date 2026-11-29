// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "meldport",
  alias: "meld",
  display: {
    name: "Meldport",
    icon: "bolt",
    color: "#2563EB",
    textIcon: "ME",
    website: "https://meldport.com",
    notice: {
      text: "Monthly free tokens, drawn from the promo funding pool.",
      apiKeyUrl: "https://console.meldport.com"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.meldport.com/v1/chat/completions",
    validateUrl: "https://api.meldport.com/v1/models",
    headers: {
      "X-Meldport-Funding": "promo"
    }
  },
  modelsFetcher: {
    url: "https://api.meldport.com/v1/models",
    type: "openai"
  }
};
