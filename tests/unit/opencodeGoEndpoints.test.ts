/**
 * OpenCode Go moved off `/zen/go/v1` (decolua/9router v0.5.116, 7ef6df5): the
 * lanes are `/inference/go/{openai,anthropic}/v1` and the listing is
 * `/inference/go/v1/models`. Key validation must also carry an
 * `x-opencode-session` (bf5c419) — without one a wrong key no longer reads as
 * refused, so it was stored as valid.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const providerValidateFetch = vi.hoisted(() => vi.fn());
vi.mock("@/server/application/use-cases/http/providers/validate/providerValidateFetch", () => ({ providerValidateFetch }));

import { PROVIDERS } from "@/server/llm-gateway/engine/config/providers";
import { PROVIDER_MODELS_CONFIG } from "@/server/application/use-cases/http/providers/[id]/models/providerModelsConfig";
import { validateProviderKey } from "@/server/application/use-cases/http/providers/validate/validateProviderKey";
import { resolveProbePlan, runProbePlan } from "@/server/llm-gateway/probe/probeCredential";

const SESSION_RE = /^validate-[0-9a-f]{16}$/;

afterEach(() => vi.clearAllMocks());

describe("OpenCode Go endpoints", () => {
  it("routes every lane through /inference/go", () => {
    const cfg = PROVIDERS["opencode-go"] as { baseUrl: string; transports: Array<{ format: string; baseUrl: string }> };
    expect(cfg.baseUrl).toBe("https://opencode.ai/inference/go/openai/v1/chat/completions");
    expect(Object.fromEntries(cfg.transports.map((t) => [t.format, t.baseUrl]))).toEqual({
      openai: "https://opencode.ai/inference/go/openai/v1/chat/completions",
      claude: "https://opencode.ai/inference/go/anthropic/v1/messages",
      "openai-responses": "https://opencode.ai/inference/go/openai/v1/responses",
    });
    expect((PROVIDER_MODELS_CONFIG["opencode-go"] as { url: string }).url).toBe("https://opencode.ai/inference/go/v1/models");
  });

  it("validates a key on the new endpoint with a key-derived session", async () => {
    providerValidateFetch.mockResolvedValue(new Response("{}", { status: 401 }));
    const result = await validateProviderKey("opencode-go", "sk-wrong", undefined);
    expect(result.ok).toBe(false);
    const [url, init] = providerValidateFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://opencode.ai/inference/go/openai/v1/chat/completions");
    const session = (init.headers as Record<string, string>)["x-opencode-session"];
    expect(session).toMatch(SESSION_RE);
    // Stable per key, never the key itself.
    await validateProviderKey("opencode-go", "sk-wrong", undefined);
    expect((providerValidateFetch.mock.calls[1][1] as RequestInit & { headers: Record<string, string> }).headers["x-opencode-session"]).toBe(session);
    expect(session).not.toContain("sk-wrong");
  });

  it("probes the stored credential the same way", async () => {
    const plan = resolveProbePlan("opencode-go");
    expect(plan?.url).toBe("https://opencode.ai/inference/go/openai/v1/chat/completions");
    const doFetch = vi.fn(async () => new Response("{}", { status: 200 }));
    await runProbePlan("opencode-go", plan!, "sk-live", doFetch as never);
    const init = (doFetch.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)["x-opencode-session"]).toMatch(SESSION_RE);
  });
});
