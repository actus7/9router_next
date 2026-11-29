export default {
  id: "synthetic",
  alias: "synthetic",
  display: {
    name: "Synthetic",
    icon: "bolt",
    color: "#A855F7",
    textIcon: "SY",
    website: "https://synthetic.new",
    notice: {
      apiKeyUrl: "https://synthetic.new",
    },
  },
  category: "apikey",
  passthroughModels: true,
  transport: {
    baseUrl: "https://api.synthetic.new/openai/v1/chat/completions",
    format: "openai",
    // /openai/v1/models is public (200 for any Bearer); /v2/quotas is authenticated.
    validateUrl: "https://api.synthetic.new/v2/quotas",
  },
  modelsFetcher: { url: "https://api.synthetic.new/openai/v1/models", type: "openai" },
  features: {
    usage: true,
    usageApikey: true,
  },
};
