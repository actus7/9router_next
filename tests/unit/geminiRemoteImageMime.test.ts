/**
 * Gemini rejects `mimeType: "image/*"` on a remote image fileData part; it
 * wants a concrete type (decolua/9router 7ba1d1c).
 */
import { describe, expect, it } from "vitest";
import { convertOpenAIContentToParts } from "@/server/llm-gateway/engine/translator/formats/gemini";

const mimeOf = (url: string) =>
  (convertOpenAIContentToParts([{ type: "image_url", image_url: { url } }]) as Array<{ fileData?: { mimeType: string } }>)[0].fileData?.mimeType;

describe("remote image MIME for Gemini", () => {
  it.each([
    ["https://x.test/a.JPG", "image/jpeg"],
    ["https://x.test/a.jpeg?w=2", "image/jpeg"],
    ["https://x.test/a.webp", "image/webp"],
    ["https://x.test/a.gif", "image/gif"],
    ["https://x.test/a.bmp", "image/bmp"],
    ["https://x.test/photo", "image/png"],
  ])("%s → %s", (url, mime) => {
    expect(mimeOf(url)).toBe(mime);
  });
});
