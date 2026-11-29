// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "iteracompute",
  alias: "itera",
  display: {
    name: "IteraCompute",
    icon: "bolt",
    color: "#0D9488",
    textIcon: "IT",
    website: "https://iteracompute.com",
    notice: {
      text: "30M free tokens per account per month (160k TPM), no paid overage. Free model: qwen/qwen3.8-27b.",
      apiKeyUrl: "https://iteracompute.com/free/"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.iteracompute.com/v1/chat/completions",
    validateUrl: "https://api.iteracompute.com/v1/models",
    timeoutMs: 120000
  },
  modelsFetcher: {
    url: "https://api.iteracompute.com/v1/models",
    type: "openai"
  }
};
