/**
 * An upstream whose stream ends on `data: [DONE]` with no trailing newline left
 * that sentinel in the buffer: the flush forwarded it raw and then appended its
 * own, so strict SSE clients read `data: [DONE]data: [DONE]` and errored
 * (decolua/9router 9ae6e14).
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/llm-gateway/engine/host/usage", () => ({
  trackPendingRequest: vi.fn(),
  appendRequestLog: vi.fn(async () => undefined),
  saveRequestDetail: vi.fn(async () => undefined),
  saveRequestUsage: vi.fn(async () => undefined),
}));

const { createPassthroughStreamWithLogger } = await import("@/server/llm-gateway/engine/utils/stream");

async function pipe(upstream: string) {
  return new Response(new Response(upstream).body!.pipeThrough(createPassthroughStreamWithLogger("openai"))).text();
}

describe("passthrough [DONE] sentinel", () => {
  it("emits one framed sentinel when the upstream's last [DONE] has no newline", async () => {
    const text = await pipe(`data: {"choices":[{"delta":{"content":"a"}}]}\n\ndata: [DONE]`);
    expect(text.match(/data: \[DONE\]/g)).toHaveLength(1);
    expect(text).not.toContain("[DONE]data:");
    expect(text.endsWith("data: [DONE]\n\n")).toBe(true);
  });

  it("still forwards a real trailing chunk that lacks a newline", async () => {
    const text = await pipe(`data: {"choices":[{"delta":{"content":"tail"}}]}`);
    expect(text).toContain(`"content":"tail"`);
    expect(text.match(/data: \[DONE\]/g)).toHaveLength(1);
  });
});
