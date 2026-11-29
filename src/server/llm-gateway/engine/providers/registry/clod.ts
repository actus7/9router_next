// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "clod",
  alias: "clod",
  display: {
    name: "CLōD",
    icon: "bolt",
    color: "#6366F1",
    textIcon: "CL",
    website: "https://clod.io",
    notice: {
      text: "Shared daily free requests. Model ids are friendly names (\"GPT OSS 120B\").",
      apiKeyUrl: "https://app.clod.io"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.clod.io/v1/chat/completions",
    validateUrl: "https://api.clod.io/v1/models",
    headers: {
      "User-Agent": "ModelHub/1.0"
    }
  },
  modelsFetcher: {
    url: "https://api.clod.io/v1/models",
    type: "openai"
  }
};
