import type { Classification, EmailKind, Invitation, InvitationPatch, InvitationState } from "../types";
import { isTerminal } from "../types";
import { formatINR } from "../format";

/**
 * The negotiation engine. Pure and deterministic: given the invitation's persisted state and a
 * classified reply, it returns the next state and which email (if any) to send.
 * The AI never makes these decisions; it only supplies the Classification.
 *
 * Hard invariants enforced here:
 *  - no offer or agreed fee ever exceeds max_fee;
 *  - CONFIRMED only when the creator explicitly accepts the exact fee currently on the table;
 *  - the max-fee counteroffer is sent at most once; clarification at most once;
 *  - exclusivity / paid-ad usage / other new terms → ESCALATED, never agreed or refused;
 *  - opt-out → no further email, ever.
 */

export interface ReplyDecision {
  action:
    | "IGNORED_TERMINAL"
    | "OPT_OUT"
    | "ESCALATE"
    | "DECLINE"
    | "CONFIRM"
    | "PROPOSE_FEE"
    | "MAX_COUNTEROFFER"
    | "DECLINE_ABOVE_MAX"
    | "CLARIFY"
    | "DECLINE_UNCLEAR";
  from: InvitationState;
  to: InvitationState;
  patch: InvitationPatch;
  creatorEmail: { kind: EmailKind; fee: number | null } | null;
  escalation: { reason: string; conditions: string[] } | null;
  suppress: boolean;
  explanation: string;
}

export interface EngineOptions {
  confidenceThreshold: number;
  maxRounds: number;
  now: string;
}

export function decideReply(inv: Invitation, c: Classification, opts: EngineOptions): ReplyDecision {
  const from = inv.state;
  const base = { from, creatorEmail: null, escalation: null, suppress: false } as const;
  const touch: InvitationPatch = { last_activity_at: opts.now, reply_count: inv.reply_count + 1 };

  if (isTerminal(from)) {
    // Late replies never reopen a closed invitation, but an opt-out is still honoured.
    return {
      ...base,
      action: "IGNORED_TERMINAL",
      to: from,
      patch: c.opt_out ? { opted_out: true, last_activity_at: opts.now } : { last_activity_at: opts.now },
      suppress: c.opt_out,
      explanation: `Invitation already ${from}; reply recorded without further action${c.opt_out ? " (opt-out recorded)" : ""}.`,
    };
  }

  // Rule 10 — opt-out beats everything; no reply is sent.
  if (c.opt_out) {
    return {
      ...base,
      action: "OPT_OUT",
      to: "DECLINED",
      patch: { ...touch, state: "DECLINED", opted_out: true, agreed_fee: null },
      suppress: true,
      explanation: "Creator asked not to be contacted. Marked DECLINED and added to the suppression list; no email sent.",
    };
  }

  // Rules 7–9 — unapproved terms go to the manager, whatever else the reply says.
  const conditions: string[] = [];
  if (c.exclusivity_requested) conditions.push("Category exclusivity");
  if (c.paid_ad_usage_requested) conditions.push("Paid advertising / content usage rights");
  if (c.other_unapproved_terms) {
    const extra = c.additional_conditions.filter((x) => !/exclusiv|usage|advert|paid ad/i.test(x));
    conditions.push(...(extra.length ? extra : ["Other commercial terms outside the brief"]));
  }
  if (conditions.length) {
    const feeNote =
      c.requested_fee !== null
        ? c.requested_fee > inv.max_fee
          ? ` The creator also asked for ${formatINR(c.requested_fee)}, which is above the approved maximum of ${formatINR(inv.max_fee)}.`
          : ` The creator also mentioned a fee of ${formatINR(c.requested_fee)} (within the approved maximum).`
        : "";
    return {
      ...base,
      action: "ESCALATE",
      to: "ESCALATED",
      patch: {
        ...touch,
        state: "ESCALATED",
        escalated: true,
        escalation_reason: `${conditions.join("; ")} requested — not covered by the campaign brief.${feeNote}`,
        requested_fee: c.requested_fee ?? inv.requested_fee,
        agreed_fee: null,
      },
      escalation: { reason: `The creator requested ${conditions.join(" and ").toLowerCase()}, which the campaign brief does not cover. No agreement has been made to ${conditions.length > 1 ? "these conditions" : "this condition"}.${feeNote}`, conditions },
      explanation: `Escalated to manager: ${conditions.join(", ")}.`,
    };
  }

  const offer = inv.offered_fee ?? inv.standard_fee;
  const confident = c.confidence >= opts.confidenceThreshold;

  // Rule 4 — explicit decline.
  if (confident && c.intent === "DECLINE" && c.acceptance_status !== "ACCEPTED" && (c.requested_fee === null || c.requested_fee <= offer)) {
    return {
      ...base,
      action: "DECLINE",
      to: "DECLINED",
      patch: { ...touch, state: "DECLINED", agreed_fee: null },
      creatorEmail: { kind: "DECLINE_ACK", fee: null },
      explanation: "Creator declined. Sent a polite acknowledgement; no further contact.",
    };
  }

  // Rules 1–3 — acceptance of the exact fee on the table.
  if (confident && c.acceptance_status === "ACCEPTED") {
    const acceptedFee = c.explicitly_accepted_fee ?? offer;
    if (acceptedFee === offer && offer <= inv.max_fee) {
      return {
        ...base,
        action: "CONFIRM",
        to: "CONFIRMED",
        patch: { ...touch, state: "CONFIRMED", agreed_fee: offer },
        creatorEmail: { kind: "CONFIRMATION", fee: offer },
        explanation: `Creator explicitly accepted ${formatINR(offer)}. Deal confirmed.`,
      };
    }
    // "Yes, for ₹X" where X differs from the offer: treat X as a fee request below.
    return feeRequest(inv, { ...c, requested_fee: acceptedFee }, offer, touch, opts, base);
  }

  if (confident && c.requested_fee !== null) return feeRequest(inv, c, offer, touch, opts, base);

  // Rule 5 — unclear (or low-confidence) reply: one clarification, then a polite no.
  if (!inv.clarification_used) {
    return {
      ...base,
      action: "CLARIFY",
      to: "CLARIFICATION_SENT",
      patch: { ...touch, state: "CLARIFICATION_SENT", clarification_used: true },
      creatorEmail: { kind: "CLARIFICATION", fee: offer },
      explanation: confident ? "Reply was unclear. Sent the one allowed clarification request." : `Low-confidence reading (${c.confidence.toFixed(2)}). Treated as unclear and sent the one allowed clarification request.`,
    };
  }
  return {
    ...base,
    action: "DECLINE_UNCLEAR",
    to: "DECLINED",
    patch: { ...touch, state: "DECLINED", agreed_fee: null },
    creatorEmail: { kind: "FINAL_DECLINE", fee: null },
    explanation: "Reply still unclear after the one clarification. Treated as a no and closed politely.",
  };
}

function feeRequest(
  inv: Invitation,
  c: Classification,
  offer: number,
  touch: InvitationPatch,
  opts: EngineOptions,
  base: Pick<ReplyDecision, "from" | "creatorEmail" | "escalation" | "suppress">,
): ReplyDecision {
  const requested = c.requested_fee!;
  if (requested > inv.max_fee) {
    if (!inv.max_offer_used) {
      return {
        ...base,
        action: "MAX_COUNTEROFFER",
        to: "MAX_OFFER_SENT",
        patch: { ...touch, state: "MAX_OFFER_SENT", requested_fee: requested, offered_fee: inv.max_fee, max_offer_used: true },
        creatorEmail: { kind: "MAX_COUNTEROFFER", fee: inv.max_fee },
        explanation: `Creator asked for ${formatINR(requested)}, above the approved maximum. Sent the one allowed counteroffer at the maximum, ${formatINR(inv.max_fee)}.`,
      };
    }
    return {
      ...base,
      action: "DECLINE_ABOVE_MAX",
      to: "DECLINED",
      patch: { ...touch, state: "DECLINED", requested_fee: requested, agreed_fee: null },
      creatorEmail: { kind: "FINAL_DECLINE", fee: inv.max_fee },
      explanation: `Creator still wants ${formatINR(requested)} after the maximum counteroffer of ${formatINR(inv.max_fee)}. Politely declined.`,
    };
  }
  // Within the approved maximum: agree to it, but the deal is only confirmed on an explicit yes.
  if (inv.reply_count + 1 >= opts.maxRounds) {
    return {
      ...base,
      action: "ESCALATE",
      to: "ESCALATED",
      patch: { ...touch, state: "ESCALATED", escalated: true, requested_fee: requested, escalation_reason: `Negotiation reached ${opts.maxRounds} replies without an explicit acceptance.` },
      escalation: { reason: `The negotiation reached ${opts.maxRounds} replies without the creator explicitly accepting a fee. Latest request: ${formatINR(requested)} (within the approved maximum). No agreement has been made.`, conditions: ["Negotiation round limit reached"] },
      explanation: "Too many negotiation rounds; handed to the manager.",
    };
  }
  return {
    ...base,
    action: "PROPOSE_FEE",
    to: "AWAITING_FEE_CONFIRMATION",
    patch: { ...touch, state: "AWAITING_FEE_CONFIRMATION", requested_fee: requested, offered_fee: requested },
    creatorEmail: { kind: "FEE_PROPOSAL", fee: requested },
    explanation: `Creator asked for ${formatINR(requested)}, within the approved maximum. Agreed in principle and asked them to explicitly confirm ${formatINR(requested)}.`,
  };
}

/** Scheduler rules (Rule 6). */
export function reminderDue(inv: Invitation, now: string): boolean {
  return inv.state === "OUTREACH_SENT" && inv.reply_count === 0 && !inv.reminder_sent && inv.reminder_due_at !== null && inv.reminder_due_at <= now;
}

export function finalDue(inv: Invitation, now: string): boolean {
  return !isTerminal(inv.state) && inv.state !== "VALIDATED" && inv.final_due_at !== null && inv.final_due_at <= now;
}
