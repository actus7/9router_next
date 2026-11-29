import { afterEach, describe, expect, it, vi } from "vitest";

import { PROVIDER_MODELS_CONFIG } from "@/server/application/use-cases/http/providers/[id]/models/providerModelsConfig";
import { getDefaultModel, getProviderModels } from "@/server/llm-gateway/engine/config/providerModels";
import { CommandCodeExecutor } from "@/server/llm-gateway/engine/executors/commandcode";

/**
 * CommandCode publishes its catalog at a public endpoint (the same one its CLI polls).
 * The dashboard and GET /v1/models list that catalog live; the registry ships no `models`.
 */
type Resolver = (connection: Record<string, unknown>) => Promise<{
  models?: Record<string, unknown>[];
  error?: string;
  status?: number;
}>;

const resolver = () => PROVIDER_MODELS_CONFIG["commandcode"]?.customResolver as Resolver | undefined;

// Shape of GET /provider/v1/models?view=client, as parsed by the CLI catalog code.
const CATALOG_RESPONSE = {
  data: [
    {
      id: "deepseek/deepseek-v4-pro",
      display: { label: "DeepSeek V4 Pro", description: "Reasoning model" },
      context_length: 256000,
      maxOutputTokens: 32000,
      inputModalities: ["text"],
      reasoningEfforts: ["low", "high"],
    },
    {
      id: "moonshotai/Kimi-K2.6",
      display: { label: "Kimi K2.6" },
      context_length: 200000,
      inputModalities: ["text", "image"],
      reasoningEfforts: [],
    },
    { id: "stealth/free-alias", display: { label: "Stealth" }, hidden: true },
  ],
};

afterEach(() => vi.restoreAllMocks());

describe("commandcode live model catalog", () => {
  it("maps the view=client rows to the dashboard shape and drops hidden aliases", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(CATALOG_RESPONSE), { status: 200 }),
    );

    const result = await resolver()!({ apiKey: "user_secret", providerSpecificData: {} });

    expect(result.models).toEqual([
      {
        id: "deepseek/deepseek-v4-pro",
        name: "DeepSeek V4 Pro",
        description: "Reasoning model",
        contextLength: 256000,
        maxOutputTokens: 32000,
        isVL: false,
        isReasoning: true,
      },
      {
        id: "moonshotai/Kimi-K2.6",
        name: "Kimi K2.6",
        description: null,
        contextLength: 200000,
        maxOutputTokens: undefined,
        isVL: true,
        isReasoning: false,
      },
    ]);
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.commandcode.ai/provider/v1/models?view=client");
  });

  it("sends the CLI identity headers and never the connection key", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(CATALOG_RESPONSE), { status: 200 }),
    );

    await resolver()!({ apiKey: "user_secret", providerSpecificData: {} });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers["x-command-code-version"]).toBe("1.88.5");
    expect(headers["User-Agent"]).toBe("cli");
    expect(headers["x-project-slug"]).toBeTruthy();
    expect(headers.Authorization).toBeUndefined();
    expect(JSON.stringify(headers)).not.toContain("user_secret");
  });

  it("reports a failed catalog instead of serving a frozen list", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("nope", { status: 503 }));

    const result = await resolver()!({ apiKey: "user_secret", providerSpecificData: {} });

    expect(result.status).toBe(502);
    expect(result.error).toMatch(/CommandCode returned no models/);
  });

  it("ships no static models array, but keeps a default model to probe with", () => {
    expect(getProviderModels("commandcode")).toEqual([]);
    expect(getDefaultModel("commandcode")).toBeTruthy();
  });

  it("executor identifies itself with the CLI header set and the connection key", () => {
    const headers = new CommandCodeExecutor().buildHeaders({ apiKey: "user_secret" } as never, true);

    expect(headers.Authorization).toBe("Bearer user_secret");
    expect(headers["x-command-code-version"]).toBe("1.88.5");
    expect(headers["x-session-id"]).toBeTruthy();
    expect(headers.Accept).toBe("text/event-stream");
  });
});
