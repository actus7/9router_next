"use client";

import { useState } from "react";
import Link from "next/link";
import { Cpu } from "lucide-react";
import Card from "@/shared/components/Card";
import { Switch } from "@/components/ui/switch";
import { translate } from "@/i18n/runtime";
import { TYPESAFE_SETTINGS_HREF } from "../typesafeProvider";

/**
 * One switch for the free Jev (OpenCode, no account). Turning it on also
 * selects Jev as the decision engine, since the free fallback is only asked
 * when the engine is Jev; turning it off leaves the engine alone.
 */
export function JevFreeCard({ initialEnabled }: { initialEnabled: boolean }) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [saving, setSaving] = useState(false);

  const handleToggle = async (next: boolean) => {
    setSaving(true);
    try {
      const updates = next ? { decisionEngine: "jev", systemOneFreeFallback: true } : { systemOneFreeFallback: false };
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updates),
      });
      if (res.ok) setEnabled(next);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card padding="xs" className="h-full">
      <div className="flex min-w-0 items-center gap-3">
        <div className="size-8 shrink-0 rounded-lg flex items-center justify-center bg-primary/10 text-primary">
          <Cpu className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-semibold">{translate("Free Jev (OpenCode)")}</h3>
          <p className="text-xs text-text-muted">
            {translate("No key needed. The judged text goes to OpenCode.")}{" "}
            <Link href={TYPESAFE_SETTINGS_HREF} className="text-primary underline-offset-4 hover:underline">{translate("Details")}</Link>
          </p>
        </div>
        <Switch
          aria-label={translate("Free Jev (OpenCode)") || "Free Jev (OpenCode)"}
          checked={enabled}
          disabled={saving}
          onCheckedChange={handleToggle}
        />
      </div>
    </Card>
  );
}
