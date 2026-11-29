import { gatewayRoute } from "@/server/application/http/gatewayRoute";
import { handleModerations } from "@/server/llm-gateway/rerank";

/** POST /v1/moderations — OpenAI-shaped moderation over the account's OpenAI, Mistral, OpenRouter and NVIDIA keys. */
export const POST = gatewayRoute(handleModerations);
