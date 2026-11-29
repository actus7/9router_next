import { randomUUID } from "crypto";
import { PROVIDERS } from "../config/providers";

/**
 * Command Code request identity, mirroring buildCommandAuthHeaders() of the official CLI
 * (command-code@1.88.5). Static headers live in the provider registry; this module adds the
 * per-process and per-session ones:
 *
 *  - x-project-slug: the CLI sends slugify(process.cwd()). 9router has no client workspace,
 *    so it reports its own working directory.
 *  - x-session-id: a fresh id per request unless the caller passes a conversation-stable one.
 */

// ponytail: covers the replacements the CLI's slugify applies to real paths; extend if a
// working directory with other scripts ever shows up in x-project-slug.
const CHAR_REPLACEMENTS = new Map<string, string>([
  ["&", " and "], ["ß", "ss"], ["ä", "ae"], ["Ä", "Ae"], ["ö", "oe"], ["Ö", "Oe"], ["ü", "ue"], ["Ü", "Ue"],
  ["æ", "ae"], ["Æ", "AE"], ["ø", "o"], ["Ø", "O"], ["œ", "oe"], ["Œ", "OE"],
  ["ð", "d"], ["Ð", "D"], ["đ", "d"], ["Đ", "D"], ["þ", "th"], ["Þ", "TH"], ["ł", "l"], ["Ł", "L"], ["ı", "i"],
]);

function transliterate(value: string): string {
  let out = "";
  for (const ch of value) out += CHAR_REPLACEMENTS.get(ch) ?? ch;
  return out.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

// Same splitting rules as @sindresorhus/slugify's decamelize (on by default).
function decamelize(value: string): string {
  return value
    .replace(/([A-Z]{2,})(\d+)/g, "$1 $2")
    .replace(/([a-z\d]+)([A-Z]{2,})/g, "$1 $2")
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-rt-z\d]+)/g, "$1 $2");
}

/** slugify(path) with the CLI's defaults: "/home/u/My Project" -> "home-u-my-project". */
export function slugifyPath(value: string): string {
  return decamelize(transliterate(String(value ?? "")))
    .toLowerCase()
    .replace(/[^a-z\d]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export const COMMAND_CODE_PROJECT_SLUG = slugifyPath(process.cwd());

export interface CommandCodeHeaderOptions {
  apiKey?: string;
  sessionId?: string;
  accept?: string;
}

export function buildCommandCodeHeaders({ apiKey, sessionId, accept }: CommandCodeHeaderOptions = {}): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((PROVIDERS.commandcode?.headers as Record<string, string> | undefined) ?? {}),
    "x-project-slug": COMMAND_CODE_PROJECT_SLUG,
    "x-session-id": sessionId || randomUUID(),
  };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  if (accept) headers.Accept = accept;
  return headers;
}
