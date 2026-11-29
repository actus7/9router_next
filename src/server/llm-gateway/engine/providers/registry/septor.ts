// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "septor",
  alias: "sept",
  display: {
    name: "Septor Labs",
    icon: "bolt",
    color: "#BE185D",
    textIcon: "SE",
    website: "https://septorlabs.com",
    notice: {
      text: "Daily free-model quota on -free routes. Named routes have been seen substituting MiniMax M2.5.",
      apiKeyUrl: "https://septorlabs.com/dashboard"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.septorlabs.com/v1/chat/completions",
    validateUrl: "https://api.septorlabs.com/v1/models",
    headers: {
      "User-Agent": "ModelHub/1.0"
    }
  },
  modelsFetcher: {
    url: "https://api.septorlabs.com/v1/models",
    type: "openai"
  }
};
