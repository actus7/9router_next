// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "apinex",
  alias: "apx",
  display: {
    name: "APINex",
    icon: "bolt",
    color: "#0EA5E9",
    textIcon: "AP",
    website: "https://apinex.bond",
    notice: {
      text: "Free-category models share a daily allowance with decisions. Never retry a paid alias.",
      apiKeyUrl: "https://apinex.bond/keys"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.apinex.bond/v1/chat/completions",
    validateUrl: "https://api.apinex.bond/v1/balance"
  },
  modelsFetcher: {
    url: "https://api.apinex.bond/v1/models",
    type: "openai"
  }
};
