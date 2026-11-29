// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "beatapi",
  alias: "beat",
  display: {
    name: "BeatAPI",
    icon: "bolt",
    color: "#F43F5E",
    textIcon: "BE",
    website: "https://beatapi.io",
    notice: {
      text: "Temporary free offer; also serves Jev decisions on /systemone. Free tier: 1 request/minute.",
      apiKeyUrl: "https://beatapi.io"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.beatapi.io/v1/chat/completions",
    validateUrl: "https://api.beatapi.io/v1/models"
  },
  modelsFetcher: {
    url: "https://api.beatapi.io/v1/models",
    type: "openai"
  }
};
