"use client";

import { useCallback, useEffect, useState } from "react";
import type { Settings } from "../types";

// Jev has two credentials, both kept on the account: a key issued by TypeSafe
// itself (saved through /api/decisions/jev/key, which tries it first), or the
// account's `vercel-ai-gateway` connection, created through the same
// validate-then-create pair the providers page uses. The TypeSafe key wins.
const GATEWAY_PROVIDER = "vercel-ai-gateway";

export type JevFeatureKey =
  | "jevSmartRouting"
  | "jevMemoryReview"
  | "jevPluginSelection"
  | "jevWriteRisk"
  | "jevSynapse"
  | "jevErrorClassification"
  | "jevGuardrails"
  | "jevSkillScan"
  | "jevLoopControl"
  | "jevDelegateModel"
  | "jevRerank"
  | "jevInventory"
  | "jevSuggestRouting"
  | "jevUsageTaxonomy";

/** Every switch this card flips: the per-use Jev flags and the standalone ones. */
export type FeatureKey = JevFeatureKey | "guardrailsPublicApi" | "systemOneFreeFallback";

export type JevTestResult =
  | { ok: true; latencyMs: number }
  | { ok: false; reason: string; status?: number; message: string };

/** Whether the account has a TypeSafe key; false when the lookup itself failed. */
async function loadTypesafeKey(setHas: (has: boolean) => void): Promise<boolean> {
  try {
    const typesafe = await fetch("/api/decisions/jev/key", { cache: "no-store" });
    if (!typesafe.ok) return false;
    setHas(((await typesafe.json()) as { typesafe?: boolean }).typesafe === true);
    return true;
  } catch (err) {
    console.error("Falha ao verificar a chave da TypeSafe:", err);
    return false;
  }
}

/** Whether an active `vercel-ai-gateway` connection exists; false when the lookup itself failed. */
async function loadGatewayKey(setHas: (has: boolean) => void): Promise<boolean> {
  try {
    const res = await fetch("/api/providers", { cache: "no-store" });
    if (!res.ok) return false;
    const data = (await res.json()) as { connections?: Array<{ provider?: string; isActive?: boolean }> };
    setHas((data.connections ?? []).some((c) => c.provider === GATEWAY_PROVIDER && c.isActive !== false));
    return true;
  } catch (err) {
    console.error("Falha ao verificar a conexão da Vercel AI Gateway:", err);
    return false;
  }
}

async function patchSettings(updates: Record<string, unknown>): Promise<boolean> {
  const res = await fetch("/api/settings", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  });
  return res.ok;
}

export function useDecisionEngine(setSettings: (update: (prev: Settings) => Settings) => void, enabled = true) {
  const [hasGatewayKey, setHasGatewayKey] = useState<boolean | null>(null);
  const [hasTypesafeKey, setHasTypesafeKey] = useState<boolean | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<JevTestResult | null>(null);
  // Both key lookups failed, so neither "no key" nor "a key" is known.
  const [keyStatusFailed, setKeyStatusFailed] = useState(false);

  // One real, billed Jev call. Every feature silently falls back to the
  // heuristic when Jev fails, so this is the only way to see that it does.
  const testJev = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch("/api/decisions/jev/test", { method: "POST" });
      setTestResult(res.ok
        ? ((await res.json()) as JevTestResult)
        : { ok: false, reason: "http", status: res.status, message: `HTTP ${res.status}` });
    } catch {
      setTestResult({ ok: false, reason: "http", message: "Could not reach the server." });
    } finally {
      setTesting(false);
    }
  };

  const refreshKeyStatus = useCallback(async () => {
    const typesafeOk = await loadTypesafeKey(setHasTypesafeKey);
    const gatewayOk = await loadGatewayKey(setHasGatewayKey);
    setKeyStatusFailed(!typesafeOk && !gatewayOk);
  }, []);

  // The decision engine is the organization's; a member's page never shows it.
  useEffect(() => {
    if (enabled) void refreshKeyStatus();
  }, [enabled, refreshKeyStatus]);

  const update = async (updates: Record<string, unknown>) => {
    try {
      if (await patchSettings(updates)) setSettings((prev) => ({ ...prev, ...updates }));
    } catch (err) {
      console.error("Falha ao atualizar o motor de decisão:", err);
    }
  };

  const connectGatewayKey = async (apiKey: string): Promise<boolean> => {
    const key = apiKey.trim();
    if (!key) return false;
    setConnecting(true);
    setError(null);
    try {
      const validate = await fetch("/api/providers/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId: GATEWAY_PROVIDER, apiKey: key }),
      });
      const verdict = (await validate.json().catch(() => ({}))) as { valid?: boolean; error?: string };
      if (!validate.ok || !verdict.valid) {
        setError(verdict.error || "Invalid API key");
        return false;
      }
      const created = await fetch("/api/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId: GATEWAY_PROVIDER, apiKey: key }),
      });
      if (!created.ok) {
        const detail = (await created.json().catch(() => ({}))) as { error?: string };
        setError(detail.error || "Could not save the key");
        return false;
      }
      setHasGatewayKey(true);
      setTestResult(null);
      return true;
    } catch (err) {
      console.error("Falha ao conectar a Vercel AI Gateway:", err);
      setError("Could not save the key");
      return false;
    } finally {
      setConnecting(false);
    }
  };

  // The server tries the key against TypeSafe before keeping it: a typo comes
  // back as the probe's reason, never as a silently dead decision engine.
  const connectTypesafeKey = async (apiKey: string): Promise<boolean> => {
    const key = apiKey.trim();
    if (!key) return false;
    setConnecting(true);
    setError(null);
    try {
      const res = await fetch("/api/decisions/jev/key", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: key }),
      });
      const result = (await res.json().catch(() => ({}))) as JevTestResult & { error?: string };
      if (!res.ok) {
        setError(("message" in result && result.message) || result.error || "Could not save the key");
        return false;
      }
      setHasTypesafeKey(true);
      setTestResult(result);
      return true;
    } catch (err) {
      console.error("Falha ao salvar a chave da TypeSafe:", err);
      setError("Could not save the key");
      return false;
    } finally {
      setConnecting(false);
    }
  };

  const removeTypesafeKey = async () => {
    setError(null);
    try {
      const res = await fetch("/api/decisions/jev/key", { method: "DELETE" });
      if (!res.ok) {
        setError("Could not remove the key");
        return;
      }
      setHasTypesafeKey(false);
      setTestResult(null);
    } catch (err) {
      console.error("Falha ao remover a chave da TypeSafe:", err);
      setError("Could not remove the key");
    }
  };

  return {
    hasGatewayKey,
    hasTypesafeKey,
    keyStatusFailed,
    refreshKeyStatus,
    connectTypesafeKey,
    removeTypesafeKey,
    connecting,
    error,
    setEngine: (engine: "heuristic" | "jev") => update({ decisionEngine: engine }),
    setFeature: (key: FeatureKey, enabled: boolean) => update({ [key]: enabled }),
    connectGatewayKey,
    testing,
    testResult,
    testJev,
  };
}
