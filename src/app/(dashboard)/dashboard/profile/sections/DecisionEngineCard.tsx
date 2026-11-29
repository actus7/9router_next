"use client";

import Card from "@/shared/components/Card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { BrainCircuit, CheckCircle2, ExternalLink, XCircle } from "lucide-react";
import JevKeySection from "./JevKeySection";
import { translate } from "@/i18n/runtime";
import type { Settings } from "../types";
import type { JevFeatureKey, useDecisionEngine } from "../hooks/useDecisionEngine";

// `translate` returns null for an unknown literal; ARIA props want a string.
const t = (text: string): string => translate(text) ?? text;

// Where Vercel sends a free-tier account to buy credits (from its own 403).
const GATEWAY_TOP_UP_URL = "https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai%3Fmodal%3Dtop-up";

const FAILURE_TEXT: Record<string, string> = {
  free_tier: "Your Vercel account is on the free tier, which has no access to Jev. Add paid credits to use it.",
  unauthorized: "The key was rejected. Remove it and save a valid one.",
  no_key: "No Jev key on this account: add a TypeSafe key or a Vercel AI Gateway connection.",
  timeout: "Jev did not answer in time.",
};

const FEATURES: Array<{ key: JevFeatureKey; title: string; description: string }> = [
  {
    key: "jevSmartRouting",
    title: "Smart routing classifier",
    description: "Jev picks the tier and capability of ambiguous requests in smart combos, instead of an LLM call.",
  },
  {
    key: "jevMemoryReview",
    title: "Memory review",
    description: "Jev decides whether a message states something worth remembering, instead of keyword matching.",
  },
  {
    key: "jevPluginSelection",
    title: "Per-turn plugin selection",
    description: "Before each chat turn, Jev drops tools that clearly do not apply. Fewer tokens; a wrong drop costs quality.",
  },
  {
    key: "jevSynapse",
    title: "Synapse learning",
    description: "Jev judges whether an answer is stable enough to reuse and whether two answers say the same thing, so paraphrases can be learned.",
  },
  {
    key: "jevWriteRisk",
    title: "Risk of pending writes",
    description: "Jev rates how risky each agent write awaiting approval is. Advisory only: you still approve or reject.",
  },
  {
    key: "jevErrorClassification",
    title: "Error classification",
    description: "Jev labels upstream errors (expired key, rate limit, outage), so retries and cooldowns target the right cause.",
  },
  {
    key: "jevGuardrails",
    title: "Content guardrails",
    description: "Jev scans untrusted content for prompt injection before it reaches the model. Secrets are always caught by pattern.",
  },
  {
    key: "jevSkillScan",
    title: "Skill selection",
    description: "Jev picks which installed skills apply to a request, instead of keyword matching.",
  },
  {
    key: "jevLoopControl",
    title: "Loop control",
    description: "Jev judges each agent step: when to continue and when to stop, instead of fixed limits.",
  },
  {
    key: "jevDelegateModel",
    title: "Delegated model choice",
    description: "Jev picks the model for a delegated subtask, instead of a fixed rule.",
  },
  {
    key: "jevRerank",
    title: "Reranking",
    description: "Jev reranks the candidate models for a request by fit, instead of the static order.",
  },
  {
    key: "jevInventory",
    title: "Inventory tagging",
    description: "Jev tags models, tools and skills in the inventory, instead of rule-based labels.",
  },
  {
    key: "jevSuggestRouting",
    title: "Routing suggestions",
    description: "Jev proposes routing setups to review, instead of the fixed heuristics.",
  },
  {
    key: "jevUsageTaxonomy",
    title: "Usage taxonomy",
    description: "Jev categorises requests into the usage taxonomy, instead of keyword matching.",
  },
];

interface DecisionEngineCardProps {
  settings: Settings;
  loading: boolean;
  engine: ReturnType<typeof useDecisionEngine>;
}

export default function DecisionEngineCard({ settings, loading, engine }: DecisionEngineCardProps) {
  const isJev = settings.decisionEngine === "jev";
  const freeFallback = settings.systemOneFreeFallback === true;
  // Jev without any credential answers nothing: every call falls back silently,
  // unless the keyless System One services are opted in.
  const noKey = engine.hasTypesafeKey === false && engine.hasGatewayKey === false && !freeFallback;

  return (
    <Card id="decision-engine" className="scroll-mt-6">
      <div className="flex items-center gap-3 mb-4">
        <div className="p-2 rounded-lg bg-info text-info-foreground shrink-0">
          <BrainCircuit className="size-5" />
        </div>
        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-semibold">{t("Decision engine")}</h2>
          <p className="text-xs sm:text-sm text-text-muted">
            {t("Who makes the platform's quick decisions: built-in heuristics, or the Jev model (TypeSafe AI), with your TypeSafe key or through your Vercel AI Gateway.")}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-4">
        <div role="group" aria-label={t("Decision engine")} className="grid grid-cols-2 gap-2">
          {(["heuristic", "jev"] as const).map((value) => (
            <Button
              key={value}
              aria-pressed={(value === "jev") === isJev}
              variant={(value === "jev") === isJev ? "primary" : "outline"}
              disabled={loading}
              onClick={() => engine.setEngine(value)}
            >
              {value === "jev" ? t("AI (Jev)") : t("Heuristic")}
            </Button>
          ))}
        </div>

        {isJev && (
          <>
            <div className="pt-2 border-t border-border/50">
              <JevKeySection engine={engine}>
                <JevTestStatus result={engine.testResult} />
              </JevKeySection>
              <div className="mt-3 flex items-start sm:items-center justify-between gap-4">
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-sm sm:text-base">{t("Free System One fallback")}</p>
                  <p className="text-xs sm:text-sm text-text-muted">
                    {t("With no key, or when Jev fails, ask the free Jev through OpenCode, then HAL-X (THX-01) and AI SENSE (clef). No account needed, but the text being judged, often the user's prompt, is sent to those services.")}
                  </p>
                </div>
                <Switch
                  aria-label={t("Free System One fallback")}
                  checked={freeFallback}
                  onCheckedChange={(checked) => engine.setFeature("systemOneFreeFallback", checked)}
                  disabled={loading}
                />
              </div>
              {noKey ? (
                <p className="mt-2 text-sm text-destructive">
                  {t("Jev is off until a key is saved: add a TypeSafe key or a Vercel AI Gateway connection above.")}
                </p>
              ) : (
                <p className="mt-2 text-xs text-text-muted">
                  {engine.hasTypesafeKey
                    ? t("Jev calls are billed to your TypeSafe account. When Jev is unreachable, every feature falls back to the heuristic.")
                    : t("Jev calls are billed to your Vercel AI Gateway. When Jev is unreachable, every feature falls back to the heuristic.")}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-4 pt-2 border-t border-border/50">
              {FEATURES.map((feature) => (
                <div key={feature.key} className="flex items-start sm:items-center justify-between gap-4">
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-sm sm:text-base">{t(feature.title)}</p>
                    <p className="text-xs sm:text-sm text-text-muted">{t(feature.description)}</p>
                  </div>
                  <Switch
                    aria-label={t(feature.title)}
                    checked={settings[feature.key] === true}
                    onCheckedChange={(checked) => engine.setFeature(feature.key, checked)}
                    disabled={loading || noKey}
                  />
                </div>
              ))}
            </div>
          </>
        )}

        <div className="flex items-start sm:items-center justify-between gap-4 pt-2 border-t border-border/50">
          <div className="flex-1 min-w-0">
            <p className="font-medium text-sm sm:text-base">{t("Public API content scan")}</p>
            <p className="text-xs sm:text-sm text-text-muted">
              {t("Also scan untrusted content coming through the public API. Adds a small check to every public API request.")}
            </p>
          </div>
          <Switch
            aria-label={t("Public API content scan")}
            checked={settings.guardrailsPublicApi === true}
            onCheckedChange={(checked) => engine.setFeature("guardrailsPublicApi", checked)}
            disabled={loading}
          />
        </div>
      </div>
    </Card>
  );
}

/** Result of the card's test call: every feature falls back silently, so this is where a broken setup shows. */
function JevTestStatus({ result }: { result: ReturnType<typeof useDecisionEngine>["testResult"] }) {
  if (!result) return null;
  if (result.ok) {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-success">
        <CheckCircle2 className="size-4 shrink-0" />
        {t("Jev answered")} · {result.latencyMs} ms
      </p>
    );
  }
  const text = FAILURE_TEXT[result.reason];
  return (
    <div role="status" className="flex flex-col gap-1 text-sm text-destructive">
      <p className="flex items-start gap-2">
        <XCircle className="size-4 shrink-0 mt-0.5" />
        <span>{text ? t(text) : t(result.message)}</span>
      </p>
      {result.reason === "free_tier" && (
        <a
          href={GATEWAY_TOP_UP_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-medium text-primary hover:underline w-fit ml-6"
        >
          {t("Add credits on Vercel")}
          <ExternalLink className="size-3.5" />
        </a>
      )}
    </div>
  );
}
