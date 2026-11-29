/**
 * Synthetic's /openai/v1/models is public and answers 200 for any Bearer, so a
 * revoked key was stored as valid. /v2/quotas is authenticated
 * (decolua/9router 402230e).
 */
import { describe, expect, it } from "vitest";
import { resolveProbePlan } from "@/server/llm-gateway/probe/probeCredential";

describe("Synthetic key validation", () => {
  it("probes the authenticated quotas endpoint, not the public listing", () => {
    expect(resolveProbePlan("synthetic")?.url).toBe("https://api.synthetic.new/v2/quotas");
  });
});
