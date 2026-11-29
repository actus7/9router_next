// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "blockrun",
  alias: "brun",
  display: {
    name: "BlockRun",
    icon: "bolt",
    color: "#22C55E",
    textIcon: "BL",
    website: "https://blockrun.ai",
    notice: {
      text: "Zero-priced models with a registered key; the roster also lists paid models. Free capacity may silently substitute a model.",
      apiKeyUrl: "https://user.blockrun.ai/dashboard/keys"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.blockrun.ai/v1/chat/completions",
    validateUrl: "https://api.blockrun.ai/v1/account"
  },
  modelsFetcher: {
    url: "https://api.blockrun.ai/v1/models",
    type: "openai"
  }
};
