/**
 * Gemini's Schema proto only allows `items` when type is ARRAY and
 * `properties`/`required` when type is OBJECT; anything else is a 400
 * (decolua/9router 8db1f4a). Unlike that port, a parameter literally named
 * `items` or `properties` must survive — the properties map is not a schema.
 */
import { describe, expect, it } from "vitest";
import { cleanJSONSchemaForAntigravity } from "@/server/llm-gateway/engine/translator/formats/gemini";

type S = Record<string, unknown>;
const clean = (s: S) => cleanJSONSchemaForAntigravity(structuredClone(s)) as S;
const prop = (s: S, name: string) => (s.properties as Record<string, S>)[name];

describe("Gemini schema type predicates", () => {
  it("drops items from a non-array and properties/required from a non-object", () => {
    const out = clean({ type: "object", properties: {
      tag: { type: "string", items: { type: "string" } },
      count: { type: "integer", properties: { x: { type: "string" } }, required: ["x"] },
    } });
    expect(prop(out, "tag").items).toBeUndefined();
    expect(prop(out, "count").properties).toBeUndefined();
    expect(prop(out, "count").required).toBeUndefined();
  });

  it("gives an array items, and infers a missing items.type", () => {
    const out = clean({ type: "object", properties: {
      bare: { type: "array" },
      rows: { type: "array", items: { properties: { id: { type: "string" } } } },
    } });
    expect(prop(out, "bare").items).toEqual({ type: "string" });
    expect((prop(out, "rows").items as S).type).toBe("object");
  });

  it("picks the structural type out of a type list", () => {
    const out = clean({ type: "object", properties: { v: { type: ["string", "array"], items: { type: "number" } } } });
    expect(prop(out, "v").type).toBe("array");
  });

  it("keeps parameters named items and properties", () => {
    const out = clean({ type: "object", properties: {
      items: { type: "array", items: { type: "string" } },
      properties: { type: "string" },
    }, required: ["items", "properties"] });
    expect(Object.keys(out.properties as S).sort()).toEqual(["items", "properties"]);
    expect(out.required).toEqual(["items", "properties"]);
  });
});
