// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "freemodel",
  alias: "fmod",
  display: {
    name: "FreeModel",
    icon: "bolt",
    color: "#EAB308",
    textIcon: "FR",
    website: "https://freemodel.in",
    notice: {
      text: "Monthly allowance after Telegram verification. A funded wallet can be charged past the allowance.",
      apiKeyUrl: "https://freemodel.in/dashboard"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://freemodel.in/v1/chat/completions",
    validateUrl: "https://freemodel.in/v1/models"
  },
  modelsFetcher: {
    url: "https://freemodel.in/v1/models",
    type: "openai"
  }
};
