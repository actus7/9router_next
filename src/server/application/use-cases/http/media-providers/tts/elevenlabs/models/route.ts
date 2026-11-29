import { NextResponse } from "next/server";
import { getProviderConnections } from "@/lib/db/repos/connectionsRepo";
import { buildTtsProviderModels, fetchElevenLabsModels } from "@/server/llm-gateway/media";

/**
 * GET /api/media-providers/tts/elevenlabs/models
 * Live TTS models for this account (cached 24h per key). Falls back to the static list when there
 * is no connection or the upstream call fails, so the picker is never empty.
 */
export async function GET(): Promise<NextResponse> {
  const staticModels = buildTtsProviderModels()["elevenlabs-tts-models"] ?? [];
  const fallback = { models: staticModels, source: "static" };
  try {
    const connections = await getProviderConnections({ provider: "elevenlabs", isActive: true });
    const apiKey = connections[0]?.apiKey as string | undefined;
    if (!apiKey) return NextResponse.json(fallback);
    const models = await fetchElevenLabsModels(apiKey);
    return NextResponse.json(models.length ? { models, source: "live" } : fallback);
  } catch {
    return NextResponse.json(fallback);
  }
}
