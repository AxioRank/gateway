import { openAiError, type OpenAiErrorBody } from "../http/translate";

/**
 * OpenAI-shaped error envelopes for a blocked or held request, so a caller's
 * existing SDK error handling surfaces them like any provider error. The status
 * codes mirror the hosted gateway: 403 for a policy block/hold offline (there is
 * no approval queue in the OSS gateway, so a hold blocks by default).
 */

export function blockedError(reason: string): OpenAiErrorBody {
  return openAiError(`blocked by AxioRank gateway: ${reason}`, "axiorank_blocked", "axiorank_policy_deny");
}

export function heldError(reason: string): OpenAiErrorBody {
  return openAiError(
    `held for review by AxioRank gateway: ${reason} The hosted product turns holds into human approvals.`,
    "axiorank_blocked",
    "axiorank_policy_hold",
  );
}
