// Application HTTP use case extracted from the Next.js route adapter.
import { tenantRoute } from "@/server/application/http/tenantRoute";
import { GET as implGET } from "@/server/application/use-cases/http/media-providers/tts/elevenlabs/models/route";

export const GET = tenantRoute(implGET);
