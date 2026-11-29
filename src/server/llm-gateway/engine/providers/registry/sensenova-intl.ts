// SenseNova international platform (platform.sensenova.ai). Same OpenAI-compatible
// wire as the China entry (sensenova.ts), different host: keys are per-site, and
// token.sensenova.cn rejects international keys, so each site is its own provider.
// No shipped model list: the catalogue comes from /v1/models.
export default {
  id: "sensenova-intl",
  alias: "sensenova-intl",
  display: {
    name: "SenseNova (Intl)",
    icon: "auto_awesome",
    color: "#5B5CE2",
    textIcon: "SN",
    website: "https://platform.sensenova.ai",
    notice: {
      text: "For international accounts (platform.sensenova.ai). China accounts (token.sensenova.cn) use the SenseNova provider.",
      apiKeyUrl: "https://platform.sensenova.ai",
    },
  },
  category: "apikey",
  thinkingConfig: {
    options: ["none", "low", "medium", "high", "max"],
    defaultMode: "high",
  },
  transport: {
    baseUrl: "https://token.sensenova.ai/v1/chat/completions",
    validateUrl: "https://token.sensenova.ai/v1/models",
    format: "openai",
  },
  serviceKinds: ["llm"],
};
