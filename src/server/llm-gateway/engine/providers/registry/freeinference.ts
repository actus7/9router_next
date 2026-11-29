// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "freeinference",
  alias: "finf",
  display: {
    name: "FreeInference",
    icon: "bolt",
    color: "#84CC16",
    textIcon: "FR",
    website: "https://freeinference.org",
    notice: {
      text: "Research service: prompts and responses are logged. Daily quota shared by chat and embeddings, reset 00:00 UTC.",
      apiKeyUrl: "https://freeinference.org"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://freeinference.org/v1/chat/completions",
    validateUrl: "https://freeinference.org/v1/models"
  },
  modelsFetcher: {
    url: "https://freeinference.org/v1/models",
    type: "openai"
  }
};
