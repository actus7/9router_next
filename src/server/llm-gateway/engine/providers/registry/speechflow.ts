export default {
  id: "speechflow",
  alias: "speechflow",
  display: {
    name: "SpeechFlow",
    icon: "mic",
    color: "#0E7490",
    textIcon: "SP",
    website: "https://speechflow.io",
    notice: {
      text: "Enter the key as keyId:keySecret. Speech-to-text for uploaded files only.",
      apiKeyUrl: "https://speechflow.io",
    },
  },
  category: "apikey",
  authType: "apikey",
  transport: null,
  models: [{ id: "speechflow-asr", name: "SpeechFlow ASR", kind: "stt" }],
  serviceKinds: ["stt"],
  sttConfig: { baseUrl: "https://api.speechflow.io/asr/file/v1/", authType: "apikey", authHeader: "keyId", format: "speechflow" },
};
