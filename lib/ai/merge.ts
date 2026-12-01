import type { Classification } from "../types";
import type { AiReply } from "./gemini";
import { extractAmounts, heuristicClassify, stripQuotedText } from "./heuristics";

export type AiOutcome = { ok: true; data: AiReply } | { ok: false; error: string };

/**
 * Combines the Gemini reading with deterministic guard-rails. Conservative by construction:
 *  - safety flags (opt-out, exclusivity, paid-ad usage, other terms) are OR-ed: either reader can raise them;
 *  - fee amounts from the model must actually appear in the reply, or they are dropped;
 *  - an ACCEPTED reading that conflicts with an explicit decline/opt-out is downgraded to UNCLEAR;
 *  - if the model failed, the heuristic reading is used and the AI error is recorded.
 */
export function mergeClassification(reply: string, subject: string, currentOffer: number | null, ai: AiOutcome): Classification {
  const { classification: h } = heuristicClassify(reply, subject, currentOffer);
  if (!ai.ok) return { ...h, ai_error: ai.error };

  const a = ai.data;
  const stripped = stripQuotedText(reply);
  const grounded = new Set(extractAmounts(stripped).map((x) => x.value));
  const ground = (fee: number | null) => (fee !== null && grounded.has(fee) ? fee : null);

  // Models sometimes echo the fee already on the table into requested_fee; that is not a new ask.
  const askedFee = a.requested_fee !== null && a.requested_fee === currentOffer && !grounded.has(a.requested_fee) ? null : a.requested_fee;
  let requested = ground(askedFee);
  let accepted = a.explicitly_accepted_fee;
  // A bare "yes" may be returned with the offer amount even though the number is not in the text.
  if (accepted !== null && !grounded.has(accepted) && accepted !== currentOffer) accepted = null;
  let confidence = a.confidence;
  if (askedFee !== null && requested === null) {
    confidence = Math.min(confidence, 0.5);
    requested = h.requested_fee; // fall back to the deterministic amount, if any
  }

  let acceptance = a.acceptance_status;
  let intent = a.intent;
  const optOut = a.opt_out || h.opt_out;
  if (acceptance === "ACCEPTED" && (optOut || h.intent === "DECLINE")) {
    acceptance = "UNCLEAR";
    intent = optOut ? "OPT_OUT" : "UNCLEAR";
    confidence = Math.min(confidence, 0.4);
  }
  if (acceptance === "ACCEPTED" && accepted === null && requested !== null && requested !== currentOffer) {
    // "Yes, but at 12k" — that is a counteroffer, not acceptance of the current offer.
    acceptance = "NOT_ACCEPTED";
    intent = "COUNTEROFFER";
  }

  const quote = a.relevant_quote && stripped.includes(a.relevant_quote.trim()) && a.relevant_quote.trim().length > 0 ? a.relevant_quote.trim() : h.relevant_quote;
  const conditions = Array.from(new Set([...a.additional_conditions, ...h.additional_conditions]));

  return {
    invite_id: h.invite_id,
    intent,
    acceptance_status: acceptance,
    requested_fee: requested,
    explicitly_accepted_fee: acceptance === "ACCEPTED" ? accepted : null,
    exclusivity_requested: a.exclusivity_requested || h.exclusivity_requested,
    paid_ad_usage_requested: a.paid_ad_usage_requested || h.paid_ad_usage_requested,
    opt_out: optOut,
    additional_conditions: conditions,
    other_unapproved_terms: a.other_unapproved_terms || h.other_unapproved_terms,
    confidence,
    explanation: a.explanation,
    relevant_quote: quote,
    source: "gemini",
    ai_error: null,
  };
}
