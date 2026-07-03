import type { ChatCompletion, UsageTokens } from "./translate";
import { extractUsage } from "./translate";

/**
 * Server-Sent-Events helpers for the two streaming modes, written for node:http
 * (plain strings the caller writes to the response), ported from the hosted
 * gateway's stream.ts.
 *  - passthrough (guardrails observing): forward the provider's SSE unchanged
 *    while scanning for the usage chunk and accumulating the completion text so
 *    the receipt still records a body hash and observed tokens.
 *  - buffered (guardrails enforcing): the full completion is fetched
 *    non-streamed, guarded, then re-emitted as SSE so a stream:true client works.
 */

/** One `data: ...\n\n` SSE frame. */
function frame(obj: unknown): string {
  return `data: ${JSON.stringify(obj)}\n\n`;
}

/**
 * Re-emit a guarded (possibly redacted) chat completion as SSE frames. Buffered
 * mode trades incremental delivery for inline redaction: one content delta per
 * choice, a finish chunk, then the usage chunk and `[DONE]`. Tool-call `index`
 * is restored (the SDK accumulates streamed tool_calls by index).
 */
export function chatCompletionToSse(completion: ChatCompletion): string[] {
  const base = {
    id: completion.id ?? "chatcmpl-axiorank",
    object: "chat.completion.chunk" as const,
    created: completion.created ?? 0,
    model: completion.model ?? "",
  };
  const events: string[] = [];
  for (const ch of completion.choices ?? []) {
    const toolCalls = Array.isArray(ch.message?.tool_calls)
      ? ch.message.tool_calls.map((tc, i) =>
          tc && typeof tc === "object" ? { index: i, ...(tc as object) } : tc,
        )
      : undefined;
    events.push(
      frame({
        ...base,
        choices: [
          {
            index: ch.index ?? 0,
            delta: {
              role: ch.message?.role ?? "assistant",
              content: ch.message?.content ?? "",
              ...(toolCalls ? { tool_calls: toolCalls } : {}),
            },
            finish_reason: null,
          },
        ],
      }),
    );
    events.push(
      frame({
        ...base,
        choices: [
          { index: ch.index ?? 0, delta: {}, finish_reason: ch.finish_reason ?? "stop" },
        ],
      }),
    );
  }
  if (completion.usage) {
    events.push(frame({ ...base, choices: [], usage: completion.usage }));
  }
  events.push("data: [DONE]\n\n");
  return events;
}

/** Result of scanning a passthrough SSE stream. */
export interface StreamScan {
  usage: UsageTokens;
  /** Accumulated assistant text across all delta chunks (for the receipt hash). */
  text: string;
}

/**
 * Scan raw SSE text (already fully read) for the usage chunk and the streamed
 * assistant content. Used on the observe/passthrough path where bytes were
 * forwarded to the client and we only need to summarize them for the receipt.
 */
export function scanSseText(raw: string): StreamScan {
  let usage: UsageTokens = { inputTokens: null, outputTokens: null };
  let text = "";
  for (const block of raw.split("\n\n")) {
    for (const line of block.split("\n")) {
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const obj = JSON.parse(payload) as {
          usage?: unknown;
          choices?: Array<{ delta?: { content?: unknown } }>;
        };
        const u = extractUsage(obj);
        if (u.inputTokens != null || u.outputTokens != null) usage = u;
        for (const c of obj.choices ?? []) {
          const d = c.delta?.content;
          if (typeof d === "string") text += d;
        }
      } catch {
        // Partial or non-JSON event: ignore and keep scanning.
      }
    }
  }
  return { usage, text };
}
