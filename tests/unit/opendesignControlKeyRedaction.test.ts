import { describe, expect, it } from "vitest";

import { withoutControlSecrets } from "@/lib/providerNormalization";

describe("withoutControlSecrets", () => {
  it("removes the OpenDesign control key from providerSpecificData", () => {
    const connection = {
      id: "c1",
      provider: "opendesign-go",
      apiKey: "sk-amr-runtime",
      providerSpecificData: { opendesignControlKey: "vela_ctrl_secret", opendesignWorkspaceId: "ws1" },
    };

    const safe = withoutControlSecrets(connection);

    expect(JSON.stringify(safe)).not.toContain("vela_ctrl_secret");
    expect(safe.providerSpecificData).toEqual({ opendesignWorkspaceId: "ws1" });
  });

  it("does not mutate the connection it is given", () => {
    const connection = {
      provider: "opendesign-go",
      providerSpecificData: { opendesignControlKey: "vela_ctrl_secret" },
    };

    withoutControlSecrets(connection);

    expect(connection.providerSpecificData.opendesignControlKey).toBe("vela_ctrl_secret");
  });

  it("passes connections without a control key through unchanged", () => {
    const connection = { provider: "deeprelay", providerSpecificData: { connectionProxyEnabled: false } };

    expect(withoutControlSecrets(connection)).toBe(connection);
  });

  it("handles connections with no providerSpecificData", () => {
    const connection = { provider: "deeprelay" };

    expect(withoutControlSecrets(connection)).toBe(connection);
  });
});
