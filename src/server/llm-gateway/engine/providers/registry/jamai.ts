// Ported from freellmapi (server/src/providers), 2026-11-28. Executor: engine/executors/jamai.ts
export default {
  id: "jamai",
  alias: "jamai",
  display: {
    name: "JamAI Base",
    icon: "bolt",
    color: "#9333EA",
    textIcon: "JA",
    website: "https://jamaibase.com",
    notice: {
      text: "Monthly ELLM allowance. Paste the key as proj_…:jamai_pat_… (project ID, colon, personal access token).",
      apiKeyUrl: "https://cloud.jamaibase.com"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.jamaibase.com/api/v1/chat/completions",
    validateUrl: "https://api.jamaibase.com/api/v1/models"
  },
  modelsFetcher: {
    url: "https://api.jamaibase.com/api/v1/models",
    type: "openai"
  }
};
