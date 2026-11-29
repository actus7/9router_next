// DeepRelay (api.deeprelay.ai) — multi-vendor gateway billed per token, keys look like `deeprelay_*`.
// Live-verified 2026-11-11:
//   GET  https://api.deeprelay.ai/v1/models            → 200, key-scoped catalogue, ids `deeprelay/<model>`
//   POST https://api.deeprelay.ai/v1/chat/completions  → 200 (Bearer)
//   POST https://api.deeprelay.ai/v1/messages          → 200 (x-api-key or Bearer)
//   POST https://api.deeprelay.ai/v1/responses         → 200 (Bearer)
// Not to be confused with deeprelayapi.cloud (a different deployment with `sk-dr*` keys).
// The catalogue is discovered from /v1/models (it mixes chat, image, video and embedding ids),
// so no shipped list; passthroughModels forwards bare ids as-is.

export default {
  id: "deeprelay",
  priority: 124,
  alias: "deeprelay",
  aliases: ["dr", "relay"],
  uiAlias: "dr",
  display: {
    name: "DeepRelay",
    icon: "hub",
    color: "#4CC6F2",
    textIcon: "DR",
    website: "https://deeprelay.ai",
    notice: {
      text: "DeepRelay gateway (deeprelay_* keys, api.deeprelay.ai): pay-per-token access to DeepSeek, Kimi, GLM, Qwen, MiniMax and more over the OpenAI, Anthropic and Responses wires. GET /v1/models lists exactly what your key can call.",
      apiKeyUrl: "https://deeprelay.ai",
    },
  },
  category: "apikey",
  authType: "apikey",
  authModes: ["apikey"],
  transport: {
    baseUrl: "https://api.deeprelay.ai/v1/chat/completions",
    validateUrl: "https://api.deeprelay.ai/v1/models",
    // Wallet balance; the spend history is fetched best-effort by the usage handler itself.
    usage: {
      url: "https://api.deeprelay.ai/v1/billing/balance",
    },
    auth: { combined: true, header: "Authorization", scheme: "bearer" },
  },
  // Multi-endpoint: match the client's sourceFormat so no translation runs.
  transports: [
    { format: "openai", baseUrl: "https://api.deeprelay.ai/v1/chat/completions", auth: { combined: true, header: "Authorization", scheme: "bearer" } },
    { format: "claude", baseUrl: "https://api.deeprelay.ai/v1/messages", auth: { combined: true, header: "Authorization", scheme: "bearer", anthropicVersion: true } },
    { format: "openai-responses", baseUrl: "https://api.deeprelay.ai/v1/responses", auth: { combined: true, header: "Authorization", scheme: "bearer" } },
  ],
  passthroughModels: true,
  features: {
    usage: true,
    usageApikey: true,
  },
};
