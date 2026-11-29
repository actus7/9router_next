export default {
  id: "speechify",
  alias: "speechify",
  display: {
    name: "Speechify",
    icon: "record_voice_over",
    color: "#2D6BFF",
    textIcon: "SF",
    website: "https://speechify.ai",
    notice: {
      text: "Speechify Free includes 500,000 characters per month shared across TTS models. Speech only, not chat.",
      apiKeyUrl: "https://console.speechify.ai",
    },
  },
  category: "apikey",
  authType: "apikey",
  serviceKinds: ["tts"],
  ttsConfig: {
    baseUrl: "https://api.speechify.ai/v1/audio/speech",
    authType: "apikey",
    authHeader: "bearer",
    format: "speechify-tts",
    models: [
      { id: "simba-3.2", name: "Simba 3.2" },
      { id: "simba-3.0", name: "Simba 3.0" },
    ],
  },
};
