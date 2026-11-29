import { describe, expect, it, vi, beforeEach } from "vitest";

const proxyAwareFetch = vi.hoisted(() => vi.fn());
vi.mock("@/server/llm-gateway/engine/utils/proxyFetch", () => ({ proxyAwareFetch }));

import { resolveQoderModels } from "@/server/llm-gateway/engine/services/qoderModels";

let seq = 0;
function freshCredentials() {
  seq += 1;
  return {
    accessToken: `token-${seq}`,
    providerSpecificData: { userId: `user-${seq}`, machineId: "m" },
  };
}

describe("Qoder live catalog", () => {
  beforeEach(() => {
    proxyAwareFetch.mockReset();
  });

  it("lists models the IDE hides (enable:false) alongside enabled ones, keeping their config", async () => {
    proxyAwareFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        chat: [
          { key: "visible-model", display_name: "Visible", enable: true },
          { key: "hidden-model", display_name: "Hidden", enable: false },
        ],
      }),
    });

    const result = await resolveQoderModels(freshCredentials());

    expect(result?.models.map((m) => m.id)).toEqual(["visible-model", "hidden-model"]);
    expect(result?.models[1].name).toBe("Hidden");
    expect(result?.rawConfigs.get("hidden-model")).toMatchObject({ enable: false });
  });
});
