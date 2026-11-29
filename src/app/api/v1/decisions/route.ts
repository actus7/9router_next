import { gatewayRoute } from "@/server/application/http/gatewayRoute";
import { handleDecisionPOST } from "@/server/application/use-cases/http/v1/decisions";

/** POST /v1/decisions — System One typed decisions over the account's decision providers. */
export const POST = gatewayRoute(handleDecisionPOST);
