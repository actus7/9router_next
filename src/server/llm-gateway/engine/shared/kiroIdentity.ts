/**
 * The User-Agent pair the Kiro IDE sends, shared by every Kiro / Amazon Q call
 * so no caller falls below Kiro's client-version gate on its own. Since
 * 2026-11-09 the gate answers "This version of Kiro is no longer supported" to
 * `kiro-ide/1.0.0`, `KiroIDE-0.10.32` and `kiro-cli/1.0.0`; the floor rises to
 * IDE 0.12.291 on 2027-01-15. Version from the official stable metadata
 * (prod.download.desktop.kiro.dev/stable/metadata-linux-x64-stable.json).
 * Ported from decolua/9router (#5613).
 */
import { createHash } from "crypto";

export const KIRO_IDE_VERSION = "1.4.154";
const KIRO_SDK_VERSION = "1.0.0";
const KIRO_AGENT_OS = "windows";
const KIRO_AGENT_OS_VERSION = "10.0.26200";
const KIRO_NODE_VERSION = "22.21.1";

// The IDE uses one AWS SDK client per API and each names itself in the UA:
// streaming for generateAssistantResponse, runtime for models/profiles/usage.
const KIRO_SDK_CLIENTS = {
  streaming: { api: "codewhispererstreaming", metrics: "E" },
  runtime: { api: "codewhispererruntime", metrics: "N,E" },
} as const;

export type KiroSdkClient = keyof typeof KIRO_SDK_CLIENTS;

interface KiroIdentitySeed {
  accessToken?: string | null;
  refreshToken?: string | null;
  apiKey?: string | null;
  providerSpecificData?: Record<string, unknown> | null;
}

/**
 * The machine id is a sha256 of the account's most stable identifier: a
 * rotating access token keeps the same id, and no raw credential reaches the
 * header.
 */
export function buildKiroIdentityHeaders(credentials?: KiroIdentitySeed | null, client: KiroSdkClient = "runtime"): Record<string, string> {
  const psd = credentials?.providerSpecificData;
  const seed = psd?.clientId || credentials?.refreshToken || psd?.profileArn || credentials?.apiKey || credentials?.accessToken || "kiro-anonymous";
  const machineId = createHash("sha256").update(String(seed)).digest("hex");
  const { api, metrics } = KIRO_SDK_CLIENTS[client];
  const identity = `KiroIDE-${KIRO_IDE_VERSION}-${machineId}`;
  return {
    "User-Agent":
      `aws-sdk-js/${KIRO_SDK_VERSION} ua/2.1 os/${KIRO_AGENT_OS}#${KIRO_AGENT_OS_VERSION} ` +
      `lang/js md/nodejs#${KIRO_NODE_VERSION} api/${api}#${KIRO_SDK_VERSION} m/${metrics} ${identity}`,
    "x-amz-user-agent": `aws-sdk-js/${KIRO_SDK_VERSION} ${identity}`,
  };
}
