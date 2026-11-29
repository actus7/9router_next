// Ported from freellmapi (server/src/providers/aclide.ts), 2026-11-28.
// ACLIDE serves the OpenAI Responses API only (no /chat/completions), so the
// default executor and the openai-responses translator carry it. freellmapi
// buffers with stream:false; streaming upstream is unverified without a key.
export default {
  id: "aclide",
  alias: "aclide",
  display: {
    name: "ACLIDE",
    icon: "bolt",
    color: "#0F766E",
    textIcon: "AC",
    website: "https://aclide.com",
    notice: {
      text: "Shared monthly credits. Responses API only.",
      apiKeyUrl: "https://aclide.com/en/dashboard/api-keys",
    },
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://aclide.com/v1/responses",
    validateUrl: "https://aclide.com/v1/models",
    format: "openai-responses",
  },
  modelsFetcher: { url: "https://aclide.com/v1/models", type: "openai" },
};
