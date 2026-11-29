export default {
  id: "commandcode",
  priority: 100,
  alias: "commandcode",
  aliases: [
    "cmc",
  ],
  uiAlias: "cmc",
  display: {
    name: "Command Code",
    icon: "smart_toy",
    color: "#000000",
    textIcon: "CC",
    website: "https://commandcode.ai",
    notice: {
      text: "Use your CommandCode CLI API key (starts with user_...) from ~/.commandcode/auth.json or commandcode.ai/studio.",
      apiKeyUrl: "https://commandcode.ai/studio",
    },
  },
  category: "apikey",
  transport: {
    baseUrl: "https://api.commandcode.ai/alpha/generate",
    format: "commandcode",
    forceStream: true,
    // Static identity headers of command-code@1.88.5 buildCommandAuthHeaders().
    // x-project-slug and x-session-id are dynamic: see shared/commandCodeHeaders.ts.
    headers: {
      "User-Agent": "cli",
      "x-command-code-version": "1.88.5",
      "x-cli-environment": "production",
      "x-cli-surface": "cli",
      "x-taste-learning": "false",
    },
  },
  // No `models`: the catalog is listed live (providerModelsCustomResolvers). This one entry is
  // only the model the key validation probe sends (getDefaultModel).
  modelOverrides: {
    "deepseek/deepseek-v4-flash": {},
  },
};
