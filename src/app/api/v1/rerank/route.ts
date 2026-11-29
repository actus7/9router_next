import { gatewayRoute } from "@/server/application/http/gatewayRoute";
import { handleRerank } from "@/server/llm-gateway/rerank";

/** POST /v1/rerank — Cohere/Jina-shaped rerank over the account's Cohere, Jina AI and Voyage AI keys. */
export const POST = gatewayRoute(handleRerank);
