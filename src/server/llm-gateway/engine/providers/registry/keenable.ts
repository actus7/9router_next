// Ported from freellmapi (server/src/services/search.ts), 2026-11-28.
// Request/response shapes live in engine/handlers/search/extraProviders.ts.
export default {
  id: "keenable",
  alias: "keenable",
  display: {
    name: "Keenable",
    icon: "travel_explore",
    color: "#7C3AED",
    textIcon: "KE",
    website: "https://keenable.ai",
    notice: {
      text: "Works with no key: 10 requests/second and 1,000/hour per IP. A key drops the hourly cap.",
      apiKeyUrl: "https://keenable.ai"
    }
  },
  category: "free",
  authType: "apikey",
  noAuth: true,
  noModelDiscovery: true,
  serviceKinds: [
    "webSearch"
  ],
  searchConfig: {
    baseUrl: "https://api.keenable.ai/v1",
    method: "POST",
    authType: "none",
    authHeader: "x-api-key",
    costPerQuery: 0,
    searchTypes: [
      "web"
    ],
    defaultMaxResults: 5,
    maxMaxResults: 20,
    timeoutMs: 15000
  }
};
