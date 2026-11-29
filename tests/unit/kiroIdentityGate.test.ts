/**
 * Kiro's client-version gate (since 2026-11-09) answers "This version of Kiro
 * is no longer supported" to `kiro-ide/1.0.0`, `KiroIDE-0.10.32` and the
 * `kiro-cli/1.0.0` refresh identity (decolua/9router #5613). Every Kiro call
 * must carry the current IDE identity, from one builder so they cannot drift.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const proxyAwareFetch = vi.hoisted(() => vi.fn());
vi.mock("@/server/llm-gateway/engine/utils/proxyFetch", async (orig) => ({
  ...(await orig<object>()),
  proxyAwareFetch,
}));

import { KiroExecutor } from "@/server/llm-gateway/engine/executors/kiro";
import { refreshKiroToken } from "@/server/llm-gateway/engine/services/tokenRefresh";
import { getKiroUsage } from "@/server/llm-gateway/engine/services/usage/kiro";
import { fetchKiroProfileArn } from "@/lib/oauth/providerHelpers";
import { KiroService } from "@/lib/oauth/services/kiro";

const UA_RE = /KiroIDE-1\.4\.154-[0-9a-f]{64}$/;
const AMZ_RE = /^aws-sdk-js\/1\.0\.0 KiroIDE-1\.4\.154-[0-9a-f]{64}$/;

function lower(headers: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries((headers ?? {}) as Record<string, string>)) {
    const key = k.toLowerCase();
    expect(out[key], `duplicate header ${key}`).toBeUndefined();
    out[key] = v;
  }
  return out;
}

function expectKiroIdentity(headers: unknown) {
  const h = lower(headers);
  expect(h["user-agent"]).toMatch(UA_RE);
  expect(h["x-amz-user-agent"]).toMatch(AMZ_RE);
  expect(JSON.stringify(h)).not.toMatch(/kiro-ide\/|kiro-cli|KiroIDE-0\./);
}

const okJson = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

describe("Kiro IDE identity on every call", () => {
  beforeEach(() => {
    proxyAwareFetch.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("inference (streaming client)", () => {
    const headers = new KiroExecutor().buildHeaders({ accessToken: "a", refreshToken: "r" } as never, true, "https://q.us-east-1.amazonaws.com/generateAssistantResponse");
    expectKiroIdentity(headers);
    expect(headers["User-Agent"] ?? headers["user-agent"]).toContain("api/codewhispererstreaming#1.0.0 m/E ");
  });

  it("token refresh", async () => {
    proxyAwareFetch.mockResolvedValue(okJson({ accessToken: "n", expiresIn: 3600 }));
    await refreshKiroToken("r", undefined);
    expectKiroIdentity((proxyAwareFetch.mock.calls[0][1] as RequestInit).headers);
  });

  it("usage (every attempt)", async () => {
    proxyAwareFetch.mockResolvedValue(new Response("no", { status: 500 }));
    await getKiroUsage("a", { profileArn: "arn:aws:codewhisperer:us-east-1:1:profile/x" }).catch(() => null);
    expect(proxyAwareFetch.mock.calls.length).toBeGreaterThan(0);
    for (const call of proxyAwareFetch.mock.calls) expectKiroIdentity((call[1] as RequestInit).headers);
  });

  it("profile lookup and the OAuth service calls", async () => {
    const fetchMock = vi.fn(async () => okJson({ profiles: [{ arn: "arn:aws:codewhisperer:us-east-1:1:profile/x" }], models: [{ modelId: "m" }] }));
    vi.stubGlobal("fetch", fetchMock);
    await fetchKiroProfileArn("a");
    const service = new KiroService();
    await service.listAvailableProfiles("a");
    await service.listAvailableApiKeyModels("k");
    await service.listAvailableModels("a", "arn:aws:codewhisperer:us-east-1:1:profile/x").catch(() => null);
    expect(fetchMock.mock.calls.length).toBe(4);
    for (const call of fetchMock.mock.calls) expectKiroIdentity((call as unknown as [string, RequestInit])[1].headers);
  });
});
