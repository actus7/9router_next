// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "blaze",
  alias: "blz",
  display: {
    name: "BlazeAPI",
    icon: "bolt",
    color: "#F97316",
    textIcon: "BL",
    website: "https://blazeapi.org",
    notice: {
      text: "Daily free tokens on free/* models (Discord verification). Despite the /paid path, this is the Free-plan endpoint.",
      apiKeyUrl: "https://blazeapi.org/dashboard"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.blazeapi.org/paid/v1/chat/completions",
    validateUrl: "https://api.blazeapi.org/paid/v1/usage"
  },
  modelsFetcher: {
    url: "https://api.blazeapi.org/paid/v1/models",
    type: "openai"
  }
};
