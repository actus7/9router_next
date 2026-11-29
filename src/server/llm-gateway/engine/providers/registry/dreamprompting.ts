// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "dreamprompting",
  alias: "dream",
  display: {
    name: "DreamPrompting",
    icon: "bolt",
    color: "#A855F7",
    textIcon: "DR",
    website: "https://dreamprompting.com",
    notice: {
      text: "Fail-over router with rolling 24h free tokens. Models are <upstream>/<model>; `auto` picks one.",
      apiKeyUrl: "https://dreamprompting.com"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://dreamprompting.com/api/v1/chat/completions",
    validateUrl: "https://dreamprompting.com/api/v1/models"
  },
  modelsFetcher: {
    url: "https://dreamprompting.com/api/v1/models",
    type: "openai"
  }
};
