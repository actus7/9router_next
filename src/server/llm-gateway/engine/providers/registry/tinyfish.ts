// Ported from freellmapi (server/src/services/search.ts), 2026-11-28.
// Request/response shapes live in engine/handlers/search/extraProviders.ts.
export default {
  id: "tinyfish",
  alias: "tinyfish",
  display: {
    name: "TinyFish",
    icon: "travel_explore",
    color: "#0EA5E9",
    textIcon: "TI",
    website: "https://tinyfish.ai",
    notice: {
      text: "Search is free at any wallet balance: 30 requests/minute and 500/hour.",
      apiKeyUrl: "https://tinyfish.ai"
    }
  },
  category: "apikey",
  authType: "apikey",
  serviceKinds: [
    "webSearch"
  ],
  searchConfig: {
    baseUrl: "https://api.search.tinyfish.ai",
    method: "GET",
    authType: "apikey",
    authHeader: "x-api-key",
    costPerQuery: 0,
    searchTypes: [
      "web",
      "news"
    ],
    defaultMaxResults: 5,
    maxMaxResults: 20,
    timeoutMs: 15000
  }
};
