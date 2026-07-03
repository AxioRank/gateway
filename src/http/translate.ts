/**
 * OpenAI Chat Completions payload readers. The gateway forwards request and
 * response bodies byte-for-byte; these helpers only extract the text the
 * guardrails inspect, read token usage, and shape errors the way OpenAI does so
 * existing SDK error handling keeps working.
 *
 * Ported from the hosted gateway (apps/web/lib/proxy/translate.ts). KEEP IN
 * LOCKSTEP with it so the OSS and cloud gateways treat a payload identically.
 */

/** OpenAI error envelope. SDKs surface `.error.message` / `.error.type`. */
export interface OpenAiErrorBody {
  error: { message: string; type: string; code: string | null; param: string | null };
}

export function openAiError(
  message: string,
  type: string,
  code?: string,
): OpenAiErrorBody {
  return { error: { message, type, code: code ?? null, param: null } };
}

/** Text from an OpenAI message `content` (a plain string, or a content-part array). */
export function contentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const p of content) {
      if (p && typeof p === "object" && "text" in p) {
        const t = (p as { text: unknown }).text;
        if (typeof t === "string") parts.push(t);
      }
    }
    return parts.join("\n");
  }
  return "";
}

/** Flatten chat `messages` to one text blob for content inspection. */
export function flattenMessages(messages: unknown): string {
  if (!Array.isArray(messages)) return "";
  const lines: string[] = [];
  for (const m of messages) {
    if (!m || typeof m !== "object") continue;
    const role =
      "role" in m && typeof (m as { role: unknown }).role === "string"
        ? (m as { role: string }).role
        : "";
    const text = contentToText((m as { content?: unknown }).content);
    if (text) lines.push(role ? `${role}: ${text}` : text);
  }
  return lines.join("\n");
}

export interface UsageTokens {
  inputTokens: number | null;
  outputTokens: number | null;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Read token usage from a chat-completions body or a streamed SSE chunk. */
export function extractUsage(body: unknown): UsageTokens {
  if (!body || typeof body !== "object") {
    return { inputTokens: null, outputTokens: null };
  }
  const usage = (body as { usage?: unknown }).usage;
  if (!usage || typeof usage !== "object") {
    return { inputTokens: null, outputTokens: null };
  }
  const u = usage as Record<string, unknown>;
  return {
    inputTokens: num(u.prompt_tokens) ?? num(u.input_tokens),
    outputTokens: num(u.completion_tokens) ?? num(u.output_tokens),
  };
}

/** A single choice in a chat-completion response (only the fields we touch). */
export interface ChatChoice {
  index?: number;
  message?: { role?: string; content?: unknown; tool_calls?: unknown[] };
  delta?: { role?: string; content?: unknown };
  finish_reason?: string | null;
}

/** A chat-completion response (only the fields we read or re-emit). */
export interface ChatCompletion {
  id?: string;
  object?: string;
  created?: number;
  model?: string;
  choices?: ChatChoice[];
  usage?: Record<string, unknown>;
}
