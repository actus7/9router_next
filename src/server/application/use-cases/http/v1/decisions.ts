import "server-only";

import { NextResponse } from "next/server";
import { z } from "zod";

import { listDecisionModels, runDecision } from "@/server/decisions/systemOne/router";
import { DecisionError, type DecisionRequest } from "@/server/decisions/systemOne/types";

// HTTP adapter for the public System One surface. Validation lives here; the
// routing and every backend dialect live in server/decisions/systemOne.

const MAX_STATE_CHARS = 100_000;
const MAX_QUESTIONS = 16;

const question = z.object({
  // `boolean` is the Vercel AI Gateway's name for System One's `noul`.
  type: z.enum(["choice", "noul", "score", "boolean"]),
  instructions: z.string().min(1).max(2_000),
  criteria: z.union([z.record(z.string(), z.string().max(500).nullable()), z.array(z.string().min(1).max(500)).min(2).max(16)]).optional(),
});

const body = z.object({
  model: z.string().min(1).max(200).optional(),
  state: z.union([z.string().min(1).max(MAX_STATE_CHARS), z.record(z.string(), z.unknown())]),
  questions: z.record(z.string().min(1).max(64), question).refine((q) => {
    const n = Object.keys(q).length;
    return n > 0 && n <= MAX_QUESTIONS;
  }, `between 1 and ${MAX_QUESTIONS} questions`),
});

const errorJson = (message: string, status: number, retryAfterMs?: number) =>
  NextResponse.json(
    { error: { message, type: status >= 500 ? "api_error" : "invalid_request_error" } },
    { status, headers: retryAfterMs ? { "Retry-After": String(Math.ceil(retryAfterMs / 1000)) } : undefined },
  );

export async function handleDecisionPOST(request: Request): Promise<Response> {
  const raw = await request.json().catch(() => null);
  const parsed = body.safeParse(raw);
  if (!parsed.success) {
    return errorJson(`Invalid decision request: ${parsed.error.issues.map((i) => `${i.path.join(".") || "body"} ${i.message}`).join("; ")}`, 400);
  }
  if (typeof parsed.data.state !== "string" && JSON.stringify(parsed.data.state).length > MAX_STATE_CHARS) {
    return errorJson(`state is larger than ${MAX_STATE_CHARS} characters`, 400);
  }
  const decision: DecisionRequest = {
    state: parsed.data.state,
    questions: Object.fromEntries(Object.entries(parsed.data.questions).map(([id, q]) => [id, { ...q, type: q.type === "boolean" ? "noul" : q.type }])),
  };
  for (const [id, q] of Object.entries(decision.questions)) {
    if (q.type === "choice" && (!q.criteria || Array.isArray(q.criteria) || Object.keys(q.criteria).length < 2)) {
      return errorJson(`questions.${id}: a choice question needs a criteria map with at least two options`, 400);
    }
    if (q.type === "score" && !Array.isArray(q.criteria)) return errorJson(`questions.${id}: a score question needs an ordered criteria list`, 400);
  }
  try {
    return NextResponse.json(await runDecision(decision, { model: parsed.data.model, signal: request.signal }));
  } catch (error) {
    if (error instanceof DecisionError) return errorJson(error.message, error.status, error.retryAfterMs);
    console.error("[decisions] unexpected failure:", error instanceof Error ? error.message : error);
    return errorJson("Decision failed", 502);
  }
}

export async function handleDecisionModelsGET(): Promise<Response> {
  return NextResponse.json({ object: "list", data: await listDecisionModels() });
}
