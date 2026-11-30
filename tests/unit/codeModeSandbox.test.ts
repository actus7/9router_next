import { describe, expect, it } from "vitest";
import { normalizeCode, runCodeMode } from "@/server/plugin-core/sandbox/runCodeMode";

const catalog = [
  { name: "echo", description: "Echoes its input", inputSchema: { type: "object" }, source: "builtin" },
];
const soon = () => Date.now() + 5_000;

describe("runCodeMode", () => {
  it("calls a host tool asynchronously and returns the code's value", async () => {
    const result = await runCodeMode({
      code: "async () => { const r = await tools.echo({ text: 'hi' }); return r.text + '!'; }",
      catalog,
      callTool: async (_name, args) => ({ text: args.text }),
      deadline: soon(),
    });
    expect(result).toMatchObject({ ok: true, result: "hi!" });
    expect(result.calls).toEqual([expect.objectContaining({ name: "echo", ok: true })]);
  });

  it("runs calls in parallel with Promise.all and captures console output", async () => {
    let concurrent = 0;
    let peak = 0;
    const result = await runCodeMode({
      code: [
        "const all = await Promise.all([1, 2, 3].map((n) => tools.echo({ n })));",
        "console.log('got', all.length, { last: all[2].n });",
        "return all.map((r) => r.n);",
      ].join("\n"),
      catalog,
      callTool: async (_name, args) => {
        concurrent += 1;
        peak = Math.max(peak, concurrent);
        await new Promise((resolve) => setTimeout(resolve, 10));
        concurrent -= 1;
        return args;
      },
      deadline: soon(),
    });
    expect(result).toMatchObject({ ok: true, result: [1, 2, 3], logs: ['got 3 {"last":3}'] });
    expect(peak).toBeGreaterThan(1);
  });

  it("exposes the catalogue for discovery and keeps it frozen", async () => {
    const result = await runCodeMode({
      code: "catalog[0].name = 'x'; return catalog.map((t) => t.name);",
      catalog,
      callTool: async () => null,
      deadline: soon(),
    });
    expect(result).toMatchObject({ ok: true, result: ["echo"] });
  });

  it("turns a failing tool into a rejection the code can catch", async () => {
    const result = await runCodeMode({
      code: "try { await tools.echo({}); } catch (e) { return 'caught: ' + e.message; }",
      catalog,
      callTool: async () => {
        throw new Error("boom");
      },
      deadline: soon(),
    });
    expect(result).toMatchObject({ ok: true, result: "caught: boom" });
    expect(result.calls[0]!.ok).toBe(false);
  });

  it("refuses calls beyond maxCalls", async () => {
    const result = await runCodeMode({
      code: "for (let i = 0; i < 3; i++) await tools.echo({ i }); return 'done';",
      catalog,
      callTool: async (_name, args) => args,
      deadline: soon(),
      maxCalls: 2,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/at most 2 tool calls/);
  });

  it("interrupts a runaway loop at the deadline", async () => {
    const result = await runCodeMode({
      code: "while (true) {}",
      catalog,
      callTool: async () => null,
      deadline: Date.now() + 200,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/interrupted/i);
  });

  it("gives up on a host tool that outlives the deadline", async () => {
    const result = await runCodeMode({
      code: "return await tools.echo({});",
      catalog,
      callTool: () => new Promise(() => {}),
      deadline: Date.now() + 100,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/deadline/);
  });

  it("has no network, process, module loader or timers", async () => {
    const result = await runCodeMode({
      code: "return [typeof fetch, typeof process, typeof require, typeof setTimeout, typeof __call === 'function'];",
      catalog,
      callTool: async () => null,
      deadline: soon(),
    });
    expect(result).toMatchObject({
      ok: true,
      result: ["undefined", "undefined", "undefined", "undefined", true],
    });
  });

  it("reports syntax errors and empty code", async () => {
    const base = { catalog, callTool: async () => null, deadline: soon() };
    expect((await runCodeMode({ ...base, code: "return (" })).ok).toBe(false);
    expect(await runCodeMode({ ...base, code: "  " })).toMatchObject({ ok: false, error: "code is required" });
  });
});

describe("normalizeCode", () => {
  it("strips a markdown fence and calls a function expression", () => {
    expect(normalizeCode("```js\nasync () => 1\n```")).toBe("(async () => 1)()");
  });

  it("wraps a bare body in an async function", () => {
    expect(normalizeCode("return 1;")).toBe("(async () => {\nreturn 1;\n})()");
  });
});
