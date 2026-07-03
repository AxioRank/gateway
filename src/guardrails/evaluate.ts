import { DETECTORS, scoreToolCall, scoreToolCallRedacted } from "@axiorank/detectors/node";
import type { RiskSignal } from "@axiorank/detectors";
import type { GuardrailsConfig } from "../config/schema";

/**
 * Edge guardrails: the same @axiorank/detectors engine the hosted gateway runs,
 * scoring a prompt or a completion locally on the hot path (no network). The
 * decision mirrors the platform's default posture (deny on a live secret or a
 * destructive op, deny at/above the deny threshold, hold in the review band)
 * with the thresholds made configurable.
 */

export type Decision = "allow" | "deny" | "hold";
export type GuardrailAction = "block" | "redact" | "allow";

/** Categories the redactor can mask in place; everything else must be blocked. */
const MASKABLE = new Set(["secret", "pii"]);

/**
 * Resolve what the gateway does with a scored phase given the configured mode.
 * `block` mode blocks any deny/hold. `redact` mode masks what is maskable
 * (secrets, PII) and blocks what is not (destructive, injection, egress): mask
 * what you can, block what you cannot. `observe`/`off` never act.
 */
export function resolveAction(
  result: Pick<GuardrailResult, "decision" | "signalCategories" | "redactions">,
  mode: string,
  holdAction: "block" | "allow",
): GuardrailAction {
  if (mode === "off" || mode === "observe") return "allow";
  const wouldBlock =
    result.decision === "deny" || (result.decision === "hold" && holdAction === "block");
  if (mode === "block") return wouldBlock ? "block" : "allow";
  // redact mode
  const hasUnmaskable = result.signalCategories.some((c) => !MASKABLE.has(c));
  if (wouldBlock && hasUnmaskable) return "block";
  if (result.redactions > 0) return "redact";
  return wouldBlock ? "block" : "allow";
}

export interface GuardrailResult {
  decision: Decision;
  risk: number;
  reason: string;
  rule: string | null;
  /** Deduped signal categories only (never raw evidence), for the receipt. */
  signalCategories: string[];
  /** How many spans were masked in the redacted payload. */
  redactions: number;
  /** The masked payload the caller should forward / return in redact mode. */
  redacted: Record<string, unknown>;
}

/** Count masked leaves by diffing the redacted payload against the original. */
function countRedactions(original: unknown, redacted: unknown): number {
  if (typeof original === "string") {
    return typeof redacted === "string" && redacted !== original ? 1 : 0;
  }
  if (Array.isArray(original) && Array.isArray(redacted)) {
    let n = 0;
    for (let i = 0; i < original.length; i++) n += countRedactions(original[i], redacted[i]);
    return n;
  }
  if (original && redacted && typeof original === "object" && typeof redacted === "object") {
    let n = 0;
    for (const k of Object.keys(original as Record<string, unknown>)) {
      n += countRedactions((original as Record<string, unknown>)[k], (redacted as Record<string, unknown>)[k]);
    }
    return n;
  }
  return 0;
}

/** Resolve a scored payload to a decision using the configured thresholds. */
function decide(
  score: number,
  signals: RiskSignal[],
  cfg: GuardrailsConfig,
): { decision: Decision; reason: string; rule: string | null } {
  if (signals.some((s) => s.category === "secret")) {
    return { decision: "deny", reason: "A live secret was detected in the payload.", rule: "deny-live-secret" };
  }
  if (signals.some((s) => s.category === "destructive")) {
    return { decision: "deny", reason: "A destructive operation was detected.", rule: "deny-destructive" };
  }
  if (score >= cfg.denyRisk) {
    return { decision: "deny", reason: `Risk score ${score} is at or above the ${cfg.denyRisk} threshold.`, rule: `risk>=${cfg.denyRisk}` };
  }
  if (score >= cfg.holdRisk && signals.length > 0) {
    return { decision: "hold", reason: `Risk score ${score} is in the review band (${cfg.holdRisk} to ${cfg.denyRisk - 1}).`, rule: `risk>=${cfg.holdRisk}` };
  }
  return { decision: "allow", reason: "No guardrail rule matched.", rule: null };
}

const categories = (signals: RiskSignal[]): string[] => [...new Set(signals.map((s) => s.category))];

/**
 * Score the prompt (the request's `messages` array). Returns the decision plus a
 * structurally-identical redacted copy of the messages, so redact mode masks in
 * place and forwards the masked messages.
 */
export function evaluatePrompt(
  messages: unknown,
  cfg: GuardrailsConfig,
): GuardrailResult {
  const args = { messages: messages ?? [] };
  const scored = scoreToolCall("model.prompt", args, DETECTORS, "request");
  const { decision, reason, rule } = decide(scored.score, scored.signals, cfg);
  return {
    decision,
    risk: scored.score,
    reason,
    rule,
    signalCategories: categories(scored.signals),
    redactions: countRedactions(args, scored.redactedPayload),
    redacted: scored.redactedPayload,
  };
}

/**
 * Score a completion's text. Uses the PII-redacting scorer (like the hosted
 * `model.completion` branch) and the `result` phase so the output-injection
 * detectors arm.
 */
export function evaluateCompletion(
  text: string,
  cfg: GuardrailsConfig,
): GuardrailResult & { redactedText: string } {
  const args = { completion: text };
  const scored = scoreToolCallRedacted("model.completion", args, DETECTORS, "result");
  const { decision, reason, rule } = decide(scored.score, scored.signals, cfg);
  const redactedText =
    typeof scored.redactedPayload.completion === "string" ? scored.redactedPayload.completion : text;
  return {
    decision,
    risk: scored.score,
    reason,
    rule,
    signalCategories: categories(scored.signals),
    redactions: redactedText !== text ? 1 : 0,
    redacted: scored.redactedPayload,
    redactedText,
  };
}
