import { gatewayRoute } from "@/server/application/http/gatewayRoute";
import { handleDecisionModelsGET } from "@/server/application/use-cases/http/v1/decisions";

/** GET /v1/decisions/models — the System One models and whether this account can use each. */
export const GET = gatewayRoute(handleDecisionModelsGET);
