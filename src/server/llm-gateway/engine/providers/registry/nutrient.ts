// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "nutrient",
  alias: "nutr",
  display: {
    name: "Nutrient",
    icon: "bolt",
    color: "#1D4ED8",
    textIcon: "NU",
    website: "https://nutrient.io",
    notice: {
      text: "Use the Free plan with paid overages turned off. Also serves System One decisions.",
      apiKeyUrl: "https://dashboard.nutrient.io"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.nutrient.io/ai/v1/chat/completions",
    validateUrl: "https://api.nutrient.io/ai/v1/models"
  },
  modelsFetcher: {
    url: "https://api.nutrient.io/ai/v1/models",
    type: "openai"
  }
};
