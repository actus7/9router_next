// Ported from freellmapi (server/src/providers), 2026-11-28. Executor: engine/executors/onomeo.ts
export default {
  id: "onomeo",
  alias: "onomeo",
  display: {
    name: "onomeo",
    icon: "bolt",
    color: "#DB2777",
    textIcon: "ON",
    website: "https://onomeo.com",
    notice: {
      text: "30 free calls per 5 hours, shared. The \"— via onomeo.com\" signature is stripped from answers.",
      apiKeyUrl: "https://onomeo.com/dashboard"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://onomeo.com/v1/chat/completions",
    validateUrl: "https://onomeo.com/v1/models"
  },
  modelsFetcher: {
    url: "https://onomeo.com/v1/models",
    type: "openai"
  }
};
