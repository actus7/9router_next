import { gatewayRoute } from "@/server/application/http/gatewayRoute";
import { handleDecisionPOST } from "@/server/application/use-cases/http/v1/decisions";

/** POST /v1/systemone — alias of /v1/decisions under System One's own path name. */
export const POST = gatewayRoute(handleDecisionPOST);
