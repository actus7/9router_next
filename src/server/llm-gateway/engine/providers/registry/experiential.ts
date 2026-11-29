// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "experiential",
  alias: "expl",
  display: {
    name: "Experiential Labs",
    icon: "bolt",
    color: "#14B8A6",
    textIcon: "EX",
    website: "https://experientiallabs.ai",
    notice: {
      text: "Shared monthly credits. Reasoning routes fix temperature at 1.",
      apiKeyUrl: "https://platform.experientiallabs.ai"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.experientiallabs.ai/v1/chat/completions",
    validateUrl: "https://api.experientiallabs.ai/v1/models"
  },
  modelsFetcher: {
    url: "https://api.experientiallabs.ai/v1/models",
    type: "openai"
  }
};
