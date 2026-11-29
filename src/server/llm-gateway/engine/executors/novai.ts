import { DefaultExecutor } from "./default";
import { filterOpenAIText, type TextFilter } from "../utils/openaiTextFilter";
import type { ExecuteArgs } from "./base";

/**
 * NovAI (ported from freellmapi, 2026-11-28): OpenAI-compatible. Its thinking
 * model wraps the answer in `<answer>…</answer>` and/or the native
 * `<|begin_of_box|>…<|end_of_box|>`, sometimes nested. Only an opening
 * envelope and its final closing delimiter are stripped; interior literals stay.
 * At most 512 leading bytes are ever held, never the whole answer.
 */
const THINKING_MODEL = "glm-4.1v-thinking-flash";
const WRAPPERS = [["<answer>", "</answer>"], ["<|begin_of_box|>", "<|end_of_box|>"]] as const;
const MAX_HELD = 512;

function envelopeFilter(): TextFilter {
  let state: "leading" | "wrapped" | "passthrough" = "leading";
  let held = "";
  let close = "";
  return {
    push(text) {
      let input = held + text;
      held = "";
      if (state === "leading") {
        const trimmed = input.trimStart();
        const wrapper = WRAPPERS.find(([open]) => trimmed.startsWith(open));
        if (wrapper) {
          state = "wrapped";
          close = wrapper[1];
          input = trimmed.slice(wrapper[0].length);
        } else if (input.length <= MAX_HELD && WRAPPERS.some(([open]) => open.startsWith(trimmed))) {
          held = input;
          return "";
        } else {
          state = "passthrough";
        }
      }
      if (state === "passthrough") return input;
      const trimmed = input.trimEnd();
      let hold = 0;
      if (trimmed.endsWith(close) && input.length - trimmed.length <= MAX_HELD) {
        hold = close.length + input.length - trimmed.length;
      } else {
        for (let n = Math.min(input.length, close.length - 1); n > 0; n--) {
          if (close.startsWith(input.slice(-n))) {
            hold = n;
            break;
          }
        }
      }
      held = hold ? input.slice(-hold) : "";
      return input.slice(0, input.length - hold);
    },
    flush() {
      const tail = state === "wrapped" && held.trimEnd() === close ? "" : held;
      held = "";
      state = "passthrough";
      return tail;
    },
  };
}

/** The XML envelope can hold the native box; both layers stay incremental. */
export function novaiAnswerFilter(): TextFilter {
  const outer = envelopeFilter();
  const inner = envelopeFilter();
  return {
    push: (text) => inner.push(outer.push(text)),
    flush: () => inner.push(outer.flush()) + inner.flush(),
  };
}

export class NovaiExecutor extends DefaultExecutor {
  constructor() {
    super("novai");
  }

  async execute(args: ExecuteArgs) {
    const result = await super.execute(args);
    if (args.model !== THINKING_MODEL) return result;
    return { ...result, response: filterOpenAIText(result.response, novaiAnswerFilter) };
  }
}
