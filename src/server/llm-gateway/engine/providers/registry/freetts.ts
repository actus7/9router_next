// Ported from freellmapi, 2026-11-28.
export default {
  id: "freetts",
  alias: "freetts",
  display: {
    name: "FreeTTS",
    icon: "record_voice_over",
    color: "#0EA5E9",
    textIcon: "FT",
    website: "https://freetts.org",
    notice: {
      text: "Personal use only; the audio carries a spoken watermark. Voices are neural names like en-US-JennyNeural.",
      apiKeyUrl: "https://freetts.org/dashboard?section=api-keys"
    }
  },
  category: "apikey",
  authType: "apikey",
  serviceKinds: [
    "tts"
  ],
  ttsConfig: {
    baseUrl: "https://freetts.org/api/v1/tts",
    authType: "apikey",
    authHeader: "x-api-key",
    format: "freetts-tts",
    models: [
      {
        id: "neural-tts",
        name: "Neural TTS"
      }
    ]
  }
};
