export default {
  id: "rime",
  alias: "rime",
  display: {
    name: "Rime",
    icon: "record_voice_over",
    color: "#6D5DFC",
    textIcon: "RM",
    website: "https://rime.ai",
    notice: {
      text: "Speech only, WAV output. Monthly grant shared across Rime models.",
      apiKeyUrl: "https://app.rime.ai",
    },
  },
  category: "apikey",
  authType: "apikey",
  serviceKinds: ["tts"],
  ttsConfig: {
    baseUrl: "https://mist.api.rime.ai/",
    authType: "apikey",
    authHeader: "bearer",
    format: "rime-tts",
    models: [
      { id: "coda", name: "Coda" },
      { id: "mistv3", name: "Mist v3" },
    ],
  },
};
