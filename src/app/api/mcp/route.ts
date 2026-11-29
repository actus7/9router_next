import { gatewayRoute } from "@/server/application/http/gatewayRoute";
import { handleMcpNotAllowed, handleMcpPOST } from "@/server/application/use-cases/http/mcp";

/** POST /mcp — stateless MCP server (Streamable HTTP): models, chat, web search and decisions as tools. */
export const POST = gatewayRoute(handleMcpPOST);
/** No sessions and no server-initiated stream: GET and DELETE answer 405. */
export const GET = gatewayRoute(async () => handleMcpNotAllowed());
export const DELETE = gatewayRoute(async () => handleMcpNotAllowed());
