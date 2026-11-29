// Ported from freellmapi (server/src/providers), 2026-11-28. Executor: engine/executors/sail.ts
export default {
  id: "sail",
  alias: "sail",
  display: {
    name: "Sail Research",
    icon: "bolt",
    color: "#0284C7",
    textIcon: "SA",
    website: "https://sailresearch.com",
    notice: {
      text: "$5 monthly with a payment method on file. Requests run in the background (flex window) and can take minutes.",
      apiKeyUrl: "https://app.sailresearch.com"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.sailresearch.com/v1/responses",
    validateUrl: "https://api.sailresearch.com/v1/models",
    format: "openai-responses",
    timeoutMs: 300000
  },
  modelsFetcher: {
    url: "https://api.sailresearch.com/v1/models",
    type: "openai"
  }
};
