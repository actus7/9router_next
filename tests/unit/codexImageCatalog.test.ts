import { describe, expect, it } from "vitest";

import codex from "@/server/llm-gateway/engine/providers/registry/codex";

// GPT Image 2.6 variants ship as image models of the Codex provider, with the same
// controls as the other GPT Image models (size, quality, background, detail, format).
const IMAGE_PARAMS = ["size", "quality", "background", "image_detail", "output_format"];

describe("codex registry lists the GPT Image 2.6 variants", () => {
  it.each(["gpt-image-2.6-flare", "gpt-image-2.6-sunburst"])("%s is an image model with edit support", (id) => {
    const override = (codex.modelOverrides as Record<string, Record<string, unknown>>)[id];

    expect(override).toMatchObject({
      kind: "image",
      capabilities: ["text2img", "edit"],
      params: IMAGE_PARAMS,
    });
  });
});
