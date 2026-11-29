import { describe, expect, it } from "vitest";

import REGISTRY from "@/server/llm-gateway/engine/providers/registry/index";

type Model = { id: string };

function cloudflareModelIds(): string[] {
  const entry = (REGISTRY as Array<{ id: string; models?: Model[] }>).find((e) => e.id === "cloudflare-ai");
  if (!entry?.models) throw new Error("cloudflare-ai has no embedded models");
  return entry.models.map((m) => m.id);
}

describe("Cloudflare AI catalogue (ecb4d49)", () => {
  it("drops models Cloudflare retired or no longer lists", () => {
    const ids = cloudflareModelIds();
    for (const retired of [
      "@cf/meta/llama-3.2-1b-instruct",
      "@cf/meta/llama-3.2-3b-instruct",
      "@cf/meta/llama-3.1-8b-instruct-fp8-fast",
      "@cf/meta/llama-3.1-70b-instruct-fp8-fast",
      "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b",
      "@cf/moonshotai/kimi-k2.6",
      "@cf/qwen/qwq-32b",
      "@cf/bytedance/stable-diffusion-xl-lightning",
      "@cf/stabilityai/stable-diffusion-xl-base-1.0",
    ]) {
      expect(ids).not.toContain(retired);
    }
  });

  it("adds the active replacements", () => {
    const ids = cloudflareModelIds();
    for (const added of [
      "@cf/meta/llama-4-scout-17b-16e-instruct",
      "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
      "@cf/google/gemma-4-26b-a4b-it",
      "@cf/zai-org/glm-5.3",
      "@cf/openai/gpt-oss-120b",
      "@cf/openai/gpt-oss-20b",
      "@cf/qwen/qwen3.8-27b",
    ]) {
      expect(ids).toContain(added);
    }
  });

  it("keeps every model the image handler resolves", () => {
    const ids = cloudflareModelIds();
    for (const id of ["@cf/black-forest-labs/flux-2-dev", "@cf/black-forest-labs/flux-2-klein-4b", "@cf/black-forest-labs/flux-2-klein-9b"]) {
      expect(ids).toContain(id);
    }
  });
});
