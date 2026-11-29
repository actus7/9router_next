/**
 * Rewrites the assistant text of an OpenAI chat-completions response — a JSON
 * body or an SSE stream — through an incremental filter. For providers that
 * wrap or sign their answers (onomeo's "— via onomeo.com", NovAI's answer
 * envelope): the filter holds back only what might still turn into the thing
 * it strips, and flushes it when the choice finishes or the stream ends.
 */

export interface TextFilter {
  /** Takes the next piece of text, returns what is safe to emit now. */
  push(text: string): string;
  /** End of the answer: returns whatever was held back and is real text. */
  flush(): string;
}

type Choice = { index?: number; delta?: { content?: unknown }; message?: { content?: unknown }; finish_reason?: unknown };
type Chunk = { choices?: Choice[]; [key: string]: unknown };

function filterJsonBody(text: string, makeFilter: () => TextFilter): string {
  let parsed: Chunk;
  try {
    parsed = JSON.parse(text) as Chunk;
  } catch {
    return text;
  }
  for (const choice of parsed.choices ?? []) {
    if (typeof choice.message?.content !== "string") continue;
    const filter = makeFilter();
    choice.message.content = filter.push(choice.message.content) + filter.flush();
  }
  return JSON.stringify(parsed);
}

function sseFilterStream(makeFilter: () => TextFilter): TransformStream<Uint8Array, Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const filters = new Map<number, TextFilter>();
  let buffer = "";
  let last: Chunk | null = null;

  const filterFor = (index: number) => {
    let filter = filters.get(index);
    if (!filter) filters.set(index, (filter = makeFilter()));
    return filter;
  };
  // Whatever is still held when the stream ends is real text: emit it as one
  // more chunk, shaped like the last one, before the terminator.
  const drain = (): string => {
    let out = "";
    for (const [index, filter] of filters) {
      const tail = filter.flush();
      if (tail && last) out += `data: ${JSON.stringify({ ...last, choices: [{ index, delta: { content: tail }, finish_reason: null }] })}\n\n`;
    }
    filters.clear();
    return out;
  };
  const rewriteLine = (line: string): string => {
    if (!line.startsWith("data:")) return line;
    const payload = line.slice(5).trim();
    if (payload === "[DONE]") return `${drain()}${line}`;
    let chunk: Chunk;
    try {
      chunk = JSON.parse(payload) as Chunk;
    } catch {
      return line;
    }
    if (!Array.isArray(chunk.choices)) return line;
    last = chunk;
    for (const choice of chunk.choices) {
      const filter = filterFor(choice.index ?? 0);
      if (choice.delta && typeof choice.delta.content === "string") choice.delta.content = filter.push(choice.delta.content);
      if (choice.finish_reason && choice.delta) {
        const tail = filter.flush();
        if (tail) choice.delta.content = `${typeof choice.delta.content === "string" ? choice.delta.content : ""}${tail}`;
      }
    }
    return `data: ${JSON.stringify(chunk)}`;
  };

  return new TransformStream({
    transform(bytes, controller) {
      buffer += decoder.decode(bytes, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      if (lines.length) controller.enqueue(encoder.encode(lines.map(rewriteLine).join("\n") + "\n"));
    },
    flush(controller) {
      const rest = buffer ? rewriteLine(buffer) : "";
      controller.enqueue(encoder.encode(rest + drain()));
    },
  });
}

/** Returns a new Response whose assistant text went through `makeFilter`. Errors pass untouched. */
export function filterOpenAIText(response: Response, makeFilter: () => TextFilter): Response {
  if (!response.ok || !response.body) return response;
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  const init = { status: response.status, statusText: response.statusText, headers };
  if (/text\/event-stream/i.test(response.headers.get("content-type") ?? "")) {
    return new Response(response.body.pipeThrough(sseFilterStream(makeFilter)), init);
  }
  const body = response.text().then((text) => filterJsonBody(text, makeFilter));
  return new Response(
    new ReadableStream({
      async start(controller) {
        controller.enqueue(new TextEncoder().encode(await body));
        controller.close();
      },
    }),
    init,
  );
}
