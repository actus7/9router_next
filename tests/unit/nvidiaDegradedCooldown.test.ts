import { beforeEach, describe, expect, it, vi } from "vitest";

const availability = vi.hoisted(() => ({ set: [] as Array<Record<string, unknown>> }));

vi.mock("@/lib/db/repos/modelAvailabilityRepo", () => ({
  getActiveModelAvailability: vi.fn(async () => []),
  setModelAvailability: vi.fn(async (input: Record<string, unknown>) => {
    availability.set.push(input);
  }),
  clearModelAvailability: vi.fn(async () => {}),
}));
vi.mock("@/lib/db/repos/connectionsRepo", () => ({
  getProviderConnections: vi.fn(async () => []),
  updateProviderConnection: vi.fn(async () => {}),
}));

import { checkFallbackError, isClientRequestError } from "@/server/llm-gateway/engine/services/accountFallback";
import { markAccountUnavailable } from "@/server/llm-gateway/auth/accountSelection";

/**
 * NVIDIA NIM answers HTTP 400 with "degraded" when one model's cluster is
 * unhealthy. The request is fine and the account is fine: only that model is
 * sick, so the cooldown is 15 minutes on that model alone, and the 400 must not
 * be read as a malformed request (that would return the error without rotating).
 */
const DEGRADED_BODY = '{"error":"model cluster is degraded, try again later"}';
const FIFTEEN_MIN = 15 * 60 * 1000;

describe("NVIDIA degraded cluster", () => {
  beforeEach(() => {
    availability.set = [];
  });

  it("a degraded 400 from NVIDIA cools the model for 15 minutes", () => {
    const decision = checkFallbackError(400, DEGRADED_BODY, 0, null, "nvidia");

    expect(decision.shouldFallback).toBe(true);
    expect(decision.cooldownMs).toBe(FIFTEEN_MIN);
  });

  it("the same text from another provider is not the NVIDIA rule", () => {
    const decision = checkFallbackError(400, DEGRADED_BODY, 0, null, "openai");

    expect(decision.cooldownMs).not.toBe(FIFTEEN_MIN);
  });

  it("a degraded NVIDIA 400 is not a client request error, so the account rotates", () => {
    expect(isClientRequestError(400, DEGRADED_BODY, null, "nvidia")).toBe(false);
    expect(isClientRequestError(400, DEGRADED_BODY, null, "openai")).toBe(true);
  });

  it("markAccountUnavailable locks only the degraded model for 15 minutes", async () => {
    const result = await markAccountUnavailable("conn-1", 400, DEGRADED_BODY, "nvidia", "nvidia/nemotron-3.5-embed-8b");

    expect(result.shouldFallback).toBe(true);
    expect(result.cooldownMs).toBe(FIFTEEN_MIN);
    expect(availability.set).toHaveLength(1);
    expect(availability.set[0]).toMatchObject({
      connectionId: "conn-1",
      modelId: "nvidia/nemotron-3.5-embed-8b",
      status: "cooldown",
    });
  });
});
