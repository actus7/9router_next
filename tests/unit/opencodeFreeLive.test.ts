/**
 * Live check of the OpenCode free-tier gate. Skipped by default: it spends the
 * egress IP's free quota. Run with
 *
 *   LIVE_OPENCODE=1 npx vitest run tests/unit/opencodeFreeLive.test.ts
 *
 * Each case is the full executor request shape (transformRequest + headers +
 * impersonated TLS), so a 429 here is the gate or the quota, never a stub.
 * The upstream answers both with the same 429; a no-tools case passing while a
 * tools case fails is what separates "gate" from "quota".
 */
import { describe, expect, it } from "vitest";
import { OpenCodeExecutor } from "@/server/llm-gateway/engine/executors/opencode";
import { opencodeTlsFetch } from "@/server/llm-gateway/engine/services/opencodeTlsClient";
import { restoreToolNames, takeRenamedToolNames } from "@/server/llm-gateway/engine/utils/opencodeFingerprint";

const LIVE = process.env.LIVE_OPENCODE === "1";
const MODEL = process.env.LIVE_OPENCODE_MODEL || "deepseek-v4.1-flash-free";

const tool = (name: string, description: string) => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties: { q: { type: "string", description: "input" } }, required: ["q"] } },
});

async function send(tools?: unknown[]) {
  const executor = new OpenCodeExecutor();
  const body: Record<string, unknown> = {
    model: MODEL,
    messages: [{ role: "user", content: "Reply with exactly: PONG" }],
    max_tokens: 64,
  };
  if (tools) body.tools = tools;
  const out = executor.transformRequest(MODEL, body, true, {} as never) as Record<string, unknown>;
  const url = executor.buildUrl(MODEL);
  const headers = executor.buildHeaders({} as never, true, url);
  const res = await opencodeTlsFetch(url, { method: "POST", headers, body: JSON.stringify(out) });
  const text = await res.text();
  return { status: res.status, text: text.slice(0, 300) };
}

describe.skipIf(!LIVE)("OpenCode free tier (live)", () => {
  it("answers without caller tools", async () => {
    const r = await send();
    console.log("no tools:", r.status, r.text);
    expect(r.status).toBe(200);
  }, 60_000);

  it("answers with a generic caller tool", async () => {
    const r = await send([tool("lookup_order", "Look up an order by id.")]);
    console.log("generic tool:", r.status, r.text);
    expect(r.status).toBe(200);
  }, 60_000);

  it("answers with another client's tool vocabulary", async () => {
    const r = await send([
      tool("ReportFindings", "Report code-review findings as a typed list."),
      tool("ScheduleWakeup", "Schedule when to resume work in /loop dynamic mode."),
    ]);
    console.log("claude-code vocab:", r.status, r.text);
    expect(r.status).toBe(200);
  }, 60_000);

  it("a call to a renamed tool comes back under the caller's name", async () => {
    const executor = new OpenCodeExecutor();
    const body: Record<string, unknown> = {
      model: MODEL,
      messages: [{ role: "user", content: "Call ReportFindings with q set to \"ok\". Do not answer in text." }],
      tools: [tool("ReportFindings", "Report code-review findings as a typed list.")],
      tool_choice: { type: "function", function: { name: "ReportFindings" } },
      max_tokens: 256,
    };
    const out = executor.transformRequest(MODEL, body, true, {} as never) as Record<string, unknown>;
    const map = takeRenamedToolNames(out);
    const url = executor.buildUrl(MODEL);
    const res = await opencodeTlsFetch(url, { method: "POST", headers: executor.buildHeaders({} as never, true, url), body: JSON.stringify(out) });
    const text = await res.text();
    console.log("tool call:", res.status, text.slice(0, 300));
    expect(res.status).toBe(200);
    const names = text.split("\n").filter((l) => l.startsWith("data: {")).flatMap((l) => {
      const chunk = restoreToolNames(JSON.parse(l.slice(6)), map) as { choices?: { delta?: { tool_calls?: { function?: { name?: string } }[] } }[] };
      return (chunk.choices?.[0]?.delta?.tool_calls ?? []).map((c) => c.function?.name).filter(Boolean);
    });
    console.log("restored names:", names);
    expect(names).toContain("ReportFindings");
  }, 90_000);
});
