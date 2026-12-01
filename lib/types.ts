/** Internal invitation states. Four of them are terminal and map 1:1 to the summary statuses. */
export const INVITATION_STATES = [
  "VALIDATED",
  "OUTREACH_SENT",
  "REMINDER_SENT",
  "AWAITING_FEE_CONFIRMATION",
  "MAX_OFFER_SENT",
  "CLARIFICATION_SENT",
  "CONFIRMED",
  "DECLINED",
  "NO_RESPONSE",
  "ESCALATED",
] as const;
export type InvitationState = (typeof INVITATION_STATES)[number];

export const FINAL_STATUSES = ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"] as const;
export type FinalStatus = (typeof FINAL_STATUSES)[number];

export function isTerminal(state: InvitationState): state is FinalStatus {
  return (FINAL_STATUSES as readonly string[]).includes(state);
}

export type CampaignMode = "demo" | "live";
export type CampaignStatus = "VALIDATED" | "RUNNING" | "COMPLETED";

export interface CreatorRow {
  creator_id: string;
  name: string;
  email: string;
  niche: string;
  standard_fee: number;
  max_fee: number;
  row: number;
}

export interface InvitationRow {
  invite_id: string;
  creator_id: string;
  campaign: string;
  deliverables: string;
  post_deadline: string; // ISO yyyy-mm-dd
  manager_email: string;
  row: number;
}

export interface Campaign {
  id: string;
  name: string;
  file_name: string;
  file_hash: string;
  mode: CampaignMode;
  status: CampaignStatus;
  creator_count: number;
  invitation_count: number;
  creators: CreatorRow[];
  warnings: string[];
  reminder_delay_minutes: number;
  final_window_minutes: number;
  started_at: string | null;
  completed_at: string | null;
  summary_queued_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Invitation {
  id: string;
  campaign_id: string;
  position: number;
  invite_code: string;
  creator_id: string;
  creator_name: string;
  creator_email: string;
  niche: string;
  standard_fee: number;
  max_fee: number;
  campaign_name: string;
  deliverables: string;
  post_deadline: string;
  manager_email: string;
  state: InvitationState;
  offered_fee: number | null;
  requested_fee: number | null;
  agreed_fee: number | null;
  reminder_sent: boolean;
  clarification_used: boolean;
  max_offer_used: boolean;
  reply_count: number;
  escalated: boolean;
  escalation_reason: string | null;
  opted_out: boolean;
  thread_message_ids: string[];
  outreach_sent_at: string | null;
  reminder_due_at: string | null;
  final_due_at: string | null;
  last_activity_at: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

/** Fields a state transition may change. */
export type InvitationPatch = Partial<
  Pick<
    Invitation,
    | "state"
    | "offered_fee"
    | "requested_fee"
    | "agreed_fee"
    | "reminder_sent"
    | "clarification_used"
    | "max_offer_used"
    | "reply_count"
    | "escalated"
    | "escalation_reason"
    | "opted_out"
    | "thread_message_ids"
    | "outreach_sent_at"
    | "reminder_due_at"
    | "final_due_at"
    | "last_activity_at"
  >
>;

export const EMAIL_KINDS = [
  "OUTREACH",
  "REMINDER",
  "FEE_PROPOSAL",
  "MAX_COUNTEROFFER",
  "CLARIFICATION",
  "CONFIRMATION",
  "DECLINE_ACK",
  "FINAL_DECLINE",
  "ESCALATION",
  "SUMMARY",
] as const;
export type EmailKind = (typeof EMAIL_KINDS)[number];

export type EmailTransport = "simulated" | "resend" | "gmail";
export type EmailStatus = "queued" | "sending" | "sent" | "simulated" | "failed" | "dead" | "suppressed";

export interface EmailMessage {
  id: string;
  campaign_id: string;
  invitation_id: string | null;
  kind: EmailKind;
  to_email: string;
  subject: string;
  text_body: string;
  message_id: string;
  in_reply_to: string | null;
  reference_ids: string[];
  transport: EmailTransport;
  status: EmailStatus;
  provider_id: string | null;
  attempts: number;
  last_error: string | null;
  next_attempt_at: string | null;
  idempotency_key: string;
  created_at: string;
  sent_at: string | null;
}

export type NewEmail = Pick<
  EmailMessage,
  "campaign_id" | "invitation_id" | "kind" | "to_email" | "subject" | "text_body" | "message_id" | "in_reply_to" | "reference_ids" | "transport" | "idempotency_key"
>;

export type InboundStatus = "received" | "processed" | "unmatched" | "ignored" | "failed";

export interface InboundEmail {
  id: string;
  dedupe_key: string;
  provider: "resend" | "generic" | "simulated" | "gmail";
  provider_message_id: string | null;
  from_email: string;
  subject: string;
  text_body: string;
  in_reply_to: string | null;
  reference_ids: string[];
  received_at: string;
  campaign_id: string | null;
  invitation_id: string | null;
  status: InboundStatus;
  classification: Classification | null;
  decision: Record<string, unknown> | null;
  error: string | null;
}

export interface NegotiationEvent {
  id: string;
  campaign_id: string;
  invitation_id: string;
  type: string;
  from_state: InvitationState | null;
  to_state: InvitationState | null;
  detail: Record<string, unknown>;
  created_at: string;
}

export type NewEvent = Omit<NegotiationEvent, "id" | "created_at">;

export interface Escalation {
  id: string;
  campaign_id: string;
  invitation_id: string;
  reason: string;
  conditions: string[];
  creator_quote: string;
  requested_fee: number | null;
  created_at: string;
}

export type NewEscalation = Omit<Escalation, "id" | "created_at">;

export const INTENTS = [
  "ACCEPT",
  "COUNTEROFFER",
  "DECLINE",
  "UNCLEAR",
  "EXCLUSIVITY_REQUEST",
  "PAID_AD_USAGE_REQUEST",
  "OPT_OUT",
  "MULTIPLE_CONDITIONS",
] as const;
export type Intent = (typeof INTENTS)[number];

/** The merged, guard-railed reading of one creator reply. Facts only; no decisions. */
export interface Classification {
  invite_id: string | null;
  intent: Intent;
  acceptance_status: "ACCEPTED" | "NOT_ACCEPTED" | "UNCLEAR";
  requested_fee: number | null;
  explicitly_accepted_fee: number | null;
  exclusivity_requested: boolean;
  paid_ad_usage_requested: boolean;
  opt_out: boolean;
  additional_conditions: string[];
  /** Other commercial terms outside the brief that need the manager (e.g. travel, product cost). */
  other_unapproved_terms: boolean;
  confidence: number;
  explanation: string;
  relevant_quote: string;
  source: "gemini" | "heuristic";
  ai_error: string | null;
}

/** The single connected Gmail account (tokens stored encrypted). */
export interface GmailAccount {
  email: string;
  refresh_token_enc: string;
  access_token_enc: string | null;
  access_expires_at: string | null;
  scopes: string;
  connected_at: string;
  last_polled_at: string | null;
  last_error: string | null;
}
