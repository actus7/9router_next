import { Suspense } from "react";
import type { Metadata } from "next";
import { localizedMetadata } from "@/i18n/metadata";
import { getProviders, getProviderNodes, getSettings } from "@/lib/data-access";
import ProvidersClient from "./ProvidersClient";
import { assertRequestRuntime } from "@/server/application/http/requestRuntime";
import { Spinner } from "@/shared/components/Loading";
import { withTenantPage } from "@/server/application/http/withTenantPage";
import { MetadataIsDynamic } from "@/app/metadataIsDynamic";
import { hasTypesafeKey } from "@/lib/db/repos/decisionKeysRepo";

export async function generateMetadata(): Promise<Metadata> {
  return localizedMetadata(
    "Providers | ModelHub",
    "Manage AI provider connections",
  );
}

async function ProvidersContent() {
  return withTenantPage(async () => {
    await assertRequestRuntime();
    const [providers, nodes, typesafeKey, settings] = await Promise.all([
      getProviders(),
      getProviderNodes(),
      hasTypesafeKey().catch(() => null),
      getSettings(),
    ]);
    const jevFreeEnabled = settings.decisionEngine === "jev" && settings.systemOneFreeFallback === true;

    return <ProvidersClient initialConnections={providers} initialNodes={nodes as Array<{ id: string; name?: string; type?: string; apiType?: string }>} hasTypesafeKey={typesafeKey} jevFreeEnabled={jevFreeEnabled} />;
  }, { minRole: "admin" });
}

export default function ProvidersPage() {
  return (
    <>
      <Suspense fallback={<div className="flex items-center justify-center p-10"><Spinner size="lg" /></div>}><ProvidersContent /></Suspense>
      <MetadataIsDynamic />
    </>
  );
}
