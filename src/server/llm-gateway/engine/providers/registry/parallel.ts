// Ported from freellmapi (server/src/services/search.ts), 2026-11-28.
// Request/response shapes live in engine/handlers/search/extraProviders.ts.
export default {
  id: "parallel",
  alias: "parallel",
  display: {
    name: "Parallel",
    icon: "travel_explore",
    color: "#111827",
    textIcon: "PA",
    website: "https://parallel.ai",
    notice: {
      text: "Works with no key through Parallel's public Search MCP (rate-limited per IP). A key from platform.parallel.ai switches to the REST Search API with higher limits.",
      apiKeyUrl: "https://platform.parallel.ai"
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
    baseUrl: "https://api.parallel.ai/v1",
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
