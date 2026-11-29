import { HTTP_STATUS } from "../../config/runtimeConfig";

type JsonObject = { [key: string]: unknown };

/**
 * Status and message for an upstream failure reported inside the SSE stream.
 * The upstream's own 4xx/5xx wins (a 429 must reach failover as a 429); a
 * missing or non-error status stays a 502.
 */
export function sseErrorOutcome(error: unknown): { status: number; message: string } {
  const err = (error && typeof error === "object" ? error : {}) as JsonObject;
  const code = Number(err.status ?? err.code);
  const status = Number.isInteger(code) && code >= 400 && code <= 599 ? code : HTTP_STATUS.BAD_GATEWAY;
  const message = typeof err.message === "string" && err.message ? err.message : "Upstream SSE stream failed";
  return { status, message };
}
