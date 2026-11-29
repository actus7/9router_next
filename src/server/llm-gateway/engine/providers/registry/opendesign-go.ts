// OpenDesign Go — subscription gateway at amr-link.open-design.ai ("corouter").
// Vendor-verified 2026-11-11: every lane answers with its own protocol's auth error (never 404):
//   OpenAI    POST https://amr-link.open-design.ai/v1/chat/completions
//   Claude    POST https://amr-link.open-design.ai/v1/messages
//   Responses POST https://amr-link.open-design.ai/v1/responses
// Bearer is used on every lane because the other two lanes accept nothing else.
// The catalogue is discovered from /v1/models (PROVIDER_MODELS_CONFIG), so no shipped list;
// passthroughModels covers any account-specific id.

export default {
  id: "opendesign-go",
  priority: 118,
  alias: "opendesign-go",
  aliases: [
    "odg",
    "opendesign",
  ],
  uiAlias: "odg",
  display: {
    name: "OpenDesign Go",
    icon: "design_services",
    color: "#733CEB",
    textIcon: "OD",
    website: "https://go.open-design.ai",
    notice: {
      text: "OpenDesign Go subscription (Go: $8 first month, then $10/mo). One key reaches DeepSeek, GLM, Kimi, MiMo, Qwen, GPT, Claude, Gemini and Grok over the OpenAI, Anthropic and Responses wires. Quota needs the Control Key (vela_ctrl_...) in providerSpecificData.opendesignControlKey; the sk-amr key cannot read it.",
      apiKeyUrl: "https://open-design.ai/cloud/api-keys",
    },
  },
  category: "apikey",
  authType: "apikey",
  authModes: [
    "apikey",
  ],
  hasProviderSpecificData: true,
  transport: {
    baseUrl: "https://amr-link.open-design.ai/v1/chat/completions",
    validateUrl: "https://amr-link.open-design.ai/v1/models",
    auth: {
      combined: true,
      header: "Authorization",
      scheme: "bearer",
    },
    // Time-to-headers grows with prompt size (2s empty, 11–37s at 800 KB, 20–55s on cached ~400k-token
    // sessions). The 60s header timeout aborted the slow tail and the default 502 policy re-uploaded the
    // whole prompt each time. Wait longer, retry once.
    timeoutMs: 180000,
    retry: { 502: { attempts: 1, delayMs: 2000 } },
    // Quota lives on another host with another credential; see services/usage/opendesign.ts.
    usage: { url: "https://amr-api.open-design.ai/api/v1/workspaces" },
  },
  features: {
    usage: true,
    usageApikey: true,
  },
  // Multi-endpoint: match the client's sourceFormat so no lossy translation runs.
  transports: [
    { format: "openai", baseUrl: "https://amr-link.open-design.ai/v1/chat/completions", auth: { combined: true, header: "Authorization", scheme: "bearer" } },
    { format: "claude", baseUrl: "https://amr-link.open-design.ai/v1/messages", auth: { combined: true, header: "Authorization", scheme: "bearer", anthropicVersion: true } },
    { format: "openai-responses", baseUrl: "https://amr-link.open-design.ai/v1/responses", auth: { combined: true, header: "Authorization", scheme: "bearer" } },
  ],
  passthroughModels: true,
};
