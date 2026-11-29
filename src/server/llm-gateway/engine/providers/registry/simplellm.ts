// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "simplellm",
  alias: "sllm",
  display: {
    name: "SimpleLLM",
    icon: "bolt",
    color: "#0891B2",
    textIcon: "SI",
    website: "https://simplellm.eu",
    notice: {
      text: "Shared hourly and daily free quota on free-* models.",
      apiKeyUrl: "https://app.simplellm.eu"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.simplellm.eu/v1/chat/completions",
    validateUrl: "https://api.simplellm.eu/v1/rate-limit"
  },
  modelsFetcher: {
    url: "https://api.simplellm.eu/v1/models",
    type: "openai"
  }
};
