import { DefaultExecutor } from "./default";
import { filterOpenAIText, type TextFilter } from "../utils/openaiTextFilter";
import type { ExecuteArgs } from "./base";

/**
 * onomeo (ported from freellmapi, 2026-11-28): OpenAI-compatible, but every
 * free-tier text answer ends with "\n\n— via onomeo.com", streamed as its own
 * final delta. That is provider branding, not model output, and it must not
 * reach clients or agents that parse the text.
 */
const SIGNATURE = "— via onomeo.com";
const SIGNATURE_TAIL = /\s*— via onomeo\.com\s*$/;
const SIGNATURE_FORMS = [`\n\n${SIGNATURE}`, `\n${SIGNATURE}`, SIGNATURE];

/** Length of the longest suffix of `text` that could still grow into the signature. */
function heldSuffixLength(text: string): number {
  let held = 0;
  for (const form of SIGNATURE_FORMS) {
    for (let n = Math.min(form.length, text.length); n > held; n--) {
      if (form.startsWith(text.slice(text.length - n))) {
        held = n;
        break;
      }
    }
  }
  return held;
}

export function onomeoSignatureFilter(): TextFilter {
  let held = "";
  return {
    push(text) {
      let all = held + text;
      if (all.trimEnd().endsWith(SIGNATURE)) all = all.replace(SIGNATURE_TAIL, "");
      const keep = heldSuffixLength(all);
      held = all.slice(all.length - keep);
      return all.slice(0, all.length - keep);
    },
    flush() {
      const tail = held.replace(SIGNATURE_TAIL, "");
      held = "";
      return tail;
    },
  };
}

export class OnomeoExecutor extends DefaultExecutor {
  constructor() {
    super("onomeo");
  }

  async execute(args: ExecuteArgs) {
    const result = await super.execute(args);
    return { ...result, response: filterOpenAIText(result.response, onomeoSignatureFilter) };
  }
}
