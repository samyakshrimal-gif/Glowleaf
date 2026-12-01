import { formatDateLong, formatINR, formatSummaryFee } from "../format";
import type { EmailKind, Escalation, Invitation } from "../types";

/** Subject rules: escalation and summary use the exact wording from the brief; everything else starts with [INVITE-ID]. */
export function subjectFor(kind: EmailKind, inv: Pick<Invitation, "invite_code" | "campaign_name">): string {
  if (kind === "ESCALATION") return `ESCALATION [${inv.invite_code}]`;
  if (kind === "SUMMARY") return "Creator outreach summary";
  const base = `Glowleaf Creator Collaboration — ${inv.campaign_name}`;
  return kind === "OUTREACH" ? `[${inv.invite_code}] ${base}` : `[${inv.invite_code}] Re: ${base}`;
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

const SIGN = "Best,\nGlowleaf Team";

function details(inv: Invitation, fee: number | null): string {
  return [
    `Campaign: ${inv.campaign_name}`,
    `Deliverables: ${inv.deliverables}`,
    `Posting deadline: ${formatDateLong(inv.post_deadline)}`,
    ...(fee !== null ? [`Proposed fee: ${formatINR(fee)}`] : []),
  ].join("\n");
}

export function creatorEmailBody(kind: EmailKind, inv: Invitation, fee: number | null): string {
  const hi = `Hi ${firstName(inv.creator_name)},`;
  switch (kind) {
    case "OUTREACH":
      return `${hi}

We would love to collaborate with you for our ${inv.campaign_name} campaign at Glowleaf, the Mumbai skincare brand.

Here are the collaboration details:
${details(inv, fee)}

Please reply confirming whether you accept this collaboration at the proposed fee.
If you have a different fee expectation, please share your proposed amount.

We look forward to hearing from you.

${SIGN}`;
    case "REMINDER":
      return `${hi}

Just following up on our invitation to collaborate on the ${inv.campaign_name} campaign.

${details(inv, fee)}

Could you reply to let us know whether you accept at ${fee !== null ? formatINR(fee) : "the proposed fee"}, or share your fee expectation? This is our only reminder.

${SIGN}`;
    case "FEE_PROPOSAL":
      return `${hi}

Thank you for getting back to us. We can agree to a fee of ${formatINR(fee!)} for the ${inv.campaign_name} campaign.

${details(inv, fee)}

To lock this in, please reply confirming that you accept the collaboration at ${formatINR(fee!)}. The deal is confirmed once we receive your explicit confirmation.

${SIGN}`;
    case "MAX_COUNTEROFFER":
      return `${hi}

Thank you for sharing your rate. For this campaign, the maximum fee we have approved is ${formatINR(fee!)}, and we are not able to go above it.

${details(inv, fee)}

Would you accept the collaboration at ${formatINR(fee!)}? Please reply confirming if you do.

${SIGN}`;
    case "CLARIFICATION":
      return `${hi}

Thanks for your reply. To make sure we understand you correctly, could you let us know one of the following?

1. You accept the collaboration at ${fee !== null ? formatINR(fee) : "the proposed fee"}, or
2. You would like to decline, or
3. Your specific fee expectation (an amount in ₹).

For reference, here are the details again:
${details(inv, fee)}

${SIGN}`;
    case "CONFIRMATION":
      return `${hi}

Wonderful — your collaboration on the ${inv.campaign_name} campaign is confirmed at ${formatINR(fee!)}.

${details(inv, fee).replace("Proposed fee", "Agreed fee")}

Our brand manager will follow up with the product and brief. Thank you!

${SIGN}`;
    case "DECLINE_ACK":
      return `${hi}

Thank you for letting us know. We understand, and we won't contact you further about the ${inv.campaign_name} campaign.

We hope to work together another time.

${SIGN}`;
    case "FINAL_DECLINE":
      return fee !== null
        ? `${hi}

Thank you for your time. Unfortunately we are unable to go above ${formatINR(fee)} for the ${inv.campaign_name} campaign, so we will not be able to proceed this time.

We hope to collaborate on a future campaign.

${SIGN}`
        : `${hi}

Thank you for your reply. As we haven't been able to confirm the collaboration, we will close this invitation for the ${inv.campaign_name} campaign.

We hope to collaborate on a future campaign.

${SIGN}`;
    default:
      throw new Error(`Not a creator email kind: ${kind}`);
  }
}

export function escalationBody(inv: Invitation, esc: Pick<Escalation, "reason" | "conditions" | "creator_quote" | "requested_fee">): string {
  return `Hi,

This invitation requires your decision.

Invitation: ${inv.invite_code}
Creator: ${inv.creator_name}
Creator email: ${inv.creator_email}
Campaign: ${inv.campaign_name}
Deliverables: ${inv.deliverables}
Posting deadline: ${formatDateLong(inv.post_deadline)}
Proposed fee (current offer): ${formatINR(inv.offered_fee ?? inv.standard_fee)}
Standard fee: ${formatINR(inv.standard_fee)}
Maximum approved fee: ${formatINR(inv.max_fee)}
Fee requested by creator: ${esc.requested_fee !== null ? formatINR(esc.requested_fee) : "none stated"}

Creator's request:
"${esc.creator_quote}"

Reason:
${esc.reason}

Unresolved conditions:
${esc.conditions.map((c) => `- ${c}`).join("\n")}

No agreement has been made. Please review and reply to the creator directly to proceed.

Glowleaf AI Outreach System`;
}

export function summaryLine(inv: Pick<Invitation, "invite_code" | "state" | "agreed_fee">): string {
  const fee = inv.state === "CONFIRMED" && inv.agreed_fee !== null ? formatSummaryFee(inv.agreed_fee) : "-";
  return `${inv.invite_code} | ${inv.state} | ${fee}`;
}

/** Body is exactly one line per invitation, in workbook order, nothing else. */
export function summaryBody(invitations: Pick<Invitation, "invite_code" | "state" | "agreed_fee" | "position">[]): string {
  return [...invitations].sort((a, b) => a.position - b.position).map(summaryLine).join("\n");
}
