// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "lucidity",
  alias: "lucid",
  display: {
    name: "Lucidity Composite",
    icon: "bolt",
    color: "#7C3AED",
    textIcon: "LU",
    website: "https://composite.lucidity.sh",
    notice: {
      text: "Daily free-model requests on :free routes. The roster lists 1,400+ models, most of them paid.",
      apiKeyUrl: "https://composite.lucidity.sh"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://composite.lucidity.sh/v1/chat/completions",
    validateUrl: "https://composite.lucidity.sh/v1/models"
  },
  modelsFetcher: {
    url: "https://composite.lucidity.sh/v1/models",
    type: "openai"
  }
};
