// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "zro",
  alias: "zro",
  display: {
    name: "Zro (MoonMath.ai)",
    icon: "bolt",
    color: "#111827",
    textIcon: "ZR",
    website: "https://zro.moonmath.ai",
    notice: {
      text: "Free DeepSeek usage resets daily. Other models and usage packs can be paid.",
      apiKeyUrl: "https://zro.moonmath.ai/api-keys"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://zro.moonmath.ai/v1/chat/completions",
    validateUrl: "https://zro.moonmath.ai/v1/models"
  },
  modelsFetcher: {
    url: "https://zro.moonmath.ai/v1/models",
    type: "openai"
  }
};
