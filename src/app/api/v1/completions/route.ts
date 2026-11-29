import { gatewayRoute } from "@/server/application/http/gatewayRoute";
import { handleChat, handleLegacyCompletions } from "@/server/llm-gateway/chat";
import { initTranslators } from "@/server/llm-gateway/translator";

let initialized = false;

/** POST /v1/completions — legacy text completions (editor ghost-text), served by chat models. */
async function handlePOST(request: Request) {
  if (!initialized) {
    await initTranslators();
    initialized = true;
  }
  return handleLegacyCompletions(request, (chatRequest) => handleChat(chatRequest));
}

export const POST = gatewayRoute(handlePOST);
