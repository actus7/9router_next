// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "kiosapi",
  alias: "kios",
  display: {
    name: "KiosAPI",
    icon: "bolt",
    color: "#F59E0B",
    textIcon: "KI",
    website: "https://kiosapi.id",
    notice: {
      text: "50 shared free requests per day without a top-up. The roster also lists paid models.",
      apiKeyUrl: "https://kiosapi.id/dashboard/keys"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.kiosapi.id/v1/chat/completions",
    validateUrl: "https://api.kiosapi.id/v1/models",
    timeoutMs: 90000
  },
  modelsFetcher: {
    url: "https://api.kiosapi.id/v1/models",
    type: "openai"
  }
};
