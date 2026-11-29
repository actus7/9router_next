// Ported from freellmapi (server/src/providers), 2026-11-28. OpenAI-compatible.
export default {
  id: "gizmo",
  alias: "gizmo",
  display: {
    name: "Gizmo",
    icon: "bolt",
    color: "#EC4899",
    textIcon: "GI",
    website: "https://gizmoplatforms.com",
    notice: {
      text: "Monthly free-model requests on :free routes. Text-only endpoint.",
      apiKeyUrl: "https://gizmoplatforms.com/developers"
    }
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.gizmoplatforms.com/api/v1/chat/completions",
    validateUrl: "https://api.gizmoplatforms.com/api/v1/models"
  },
  modelsFetcher: {
    url: "https://api.gizmoplatforms.com/api/v1/models",
    type: "openai"
  }
};
