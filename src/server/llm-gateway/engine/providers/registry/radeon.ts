// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "radeon",
  alias: "amd",
  display: {
    name: "AMD Radeon Cloud",
    icon: "bolt",
    color: "#ED1C24",
    textIcon: "AM",
    website: "https://developer.amd.com.cn/radeon/tokenfactory",
    notice: {
      text: "Free shared models (DeepSeek V4 Flash, Qwen3.8 Flash Next). Long reasoning requests may run up to ten minutes.",
      apiKeyUrl: "https://developer.amd.com.cn/radeon/tokenfactory"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://developer.amd.com.cn/radeon/api/v1/chat/completions",
    validateUrl: "https://developer.amd.com.cn/radeon/api/v1/models",
    timeoutMs: 600000
  },
  modelsFetcher: {
    url: "https://developer.amd.com.cn/radeon/api/v1/models",
    type: "openai"
  }
};
