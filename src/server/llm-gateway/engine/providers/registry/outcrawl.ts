// Ported from freellmapi (server/src/services/search.ts), 2026-11-28.
// Request/response shapes live in engine/handlers/search/extraProviders.ts.
export default {
  id: "outcrawl",
  alias: "outcrawl",
  display: {
    name: "Outcrawl",
    icon: "travel_explore",
    color: "#EA580C",
    textIcon: "OU",
    website: "https://outcrawl.ai",
    notice: {
      text: "1,000 free credits a month, no card. No news vertical.",
      apiKeyUrl: "https://outcrawl.ai"
    }
  },
  category: "apikey",
  authType: "apikey",
  serviceKinds: [
    "webSearch"
  ],
  searchConfig: {
    baseUrl: "https://api.outcrawl.ai/v1",
    method: "POST",
    authType: "apikey",
    authHeader: "bearer",
    costPerQuery: 0,
    freeMonthlyQuota: 1000,
    searchTypes: [
      "web"
    ],
    defaultMaxResults: 5,
    maxMaxResults: 20,
    timeoutMs: 15000
  }
};
