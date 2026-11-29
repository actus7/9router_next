import { describe, expect, it } from "vitest";

import { normalizeProviderSpecificData, stripBlankControlKey } from "@/lib/providerNormalization";

describe("stripBlankControlKey", () => {
  it("drops a blank control key so a PUT merge keeps the stored one", () => {
    const incoming = { opendesignControlKey: "" };

    const result = stripBlankControlKey(incoming);

    expect(result).toEqual({});
    expect(Object.keys(result ?? {})).not.toContain("opendesignControlKey");
  });

  it("drops a whitespace-only control key", () => {
    expect(stripBlankControlKey({ opendesignControlKey: "   " })).toEqual({});
  });

  it("keeps a filled control key trimmed", () => {
    expect(stripBlankControlKey({ opendesignControlKey: "  vela_ctrl_abc  " })).toEqual({
      opendesignControlKey: "vela_ctrl_abc",
    });
  });

  it("leaves unrelated fields alone", () => {
    const result = stripBlankControlKey({ opendesignControlKey: "", opendesignWorkspaceId: "ws1", region: "us" });

    expect(result).toEqual({ opendesignWorkspaceId: "ws1", region: "us" });
  });

  it("returns null for missing input", () => {
    expect(stripBlankControlKey(undefined)).toBeNull();
    expect(stripBlankControlKey(null)).toBeNull();
  });
});

describe("normalizeProviderSpecificData (create path)", () => {
  it("does not store a blank control key on create", () => {
    const result = normalizeProviderSpecificData("opendesign-go", {}, { opendesignControlKey: "" });

    expect(result).toBeNull();
  });

  it("stores a filled control key on create", () => {
    const result = normalizeProviderSpecificData("opendesign-go", {}, { opendesignControlKey: "vela_ctrl_abc" });

    expect(result).toEqual({ opendesignControlKey: "vela_ctrl_abc" });
  });
});
