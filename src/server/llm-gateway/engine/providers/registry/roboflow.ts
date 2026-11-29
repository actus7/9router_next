export default {
  id: "roboflow",
  alias: "roboflow",
  display: {
    name: "Roboflow",
    icon: "data_array",
    color: "#6706CE",
    textIcon: "RF",
    website: "https://roboflow.com",
    notice: {
      apiKeyUrl: "https://app.roboflow.com/settings/api",
    },
  },
  category: "apikey",
  authType: "apikey",
  transport: null,
  models: [
    { id: "clip/ViT-B-16", name: "CLIP ViT-B/16", kind: "embedding" },
    { id: "clip/ViT-B-32", name: "CLIP ViT-B/32", kind: "embedding" },
    { id: "clip/ViT-L-14", name: "CLIP ViT-L/14", kind: "embedding" },
    { id: "clip/RN50", name: "CLIP RN50", kind: "embedding" },
  ],
  serviceKinds: ["embedding"],
  embeddingConfig: {
    baseUrl: "https://serverless.roboflow.com/clip/embed_text",
  },
};
