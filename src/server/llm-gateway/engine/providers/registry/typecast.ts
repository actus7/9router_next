// Ported from freellmapi, 2026-11-28.
export default {
  id: "typecast",
  alias: "typecast",
  display: {
    name: "Typecast",
    icon: "record_voice_over",
    color: "#7C3AED",
    textIcon: "TC",
    website: "https://typecast.ai",
    notice: {
      text: "15K credits/month free; non-commercial use with attribution. Speech only. Voices are tc_/uc_ ids.",
      apiKeyUrl: "https://studio.typecast.ai/developers/api"
    }
  },
  category: "apikey",
  authType: "apikey",
  serviceKinds: [
    "tts"
  ],
  ttsConfig: {
    baseUrl: "https://api.typecast.ai/v1/text-to-speech",
    authType: "apikey",
    authHeader: "x-api-key",
    format: "typecast-tts",
    models: [
      {
        id: "ssfm-v31",
        name: "SSFM v3.1"
      },
      {
        id: "ssfm-v30",
        name: "SSFM v3.0"
      },
      {
        id: "ssfm-v21",
        name: "SSFM v2.1"
      }
    ]
  }
};
