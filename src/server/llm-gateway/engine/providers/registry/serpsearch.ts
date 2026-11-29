// Ported from freellmapi (server/src/services/search.ts), 2026-11-28.
// Request/response shapes live in engine/handlers/search/extraProviders.ts.
export default {
  id: "serpsearch",
  alias: "serp",
  display: {
    name: "SerpSearch",
    icon: "travel_explore",
    color: "#2563EB",
    textIcon: "SE",
    website: "https://serpsearch.com",
    notice: {
      text: "Google-style results. There is no account endpoint, so the key is only confirmed by a real search.",
      apiKeyUrl: "https://serpsearch.com"
    }
  },
  category: "apikey",
  authType: "apikey",
  serviceKinds: [
    "webSearch"
  ],
  searchConfig: {
    baseUrl: "https://api.serpsearch.com/api/v1",
    method: "GET",
    authType: "apikey",
    authHeader: "bearer",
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
