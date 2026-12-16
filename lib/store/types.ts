import type {
  Campaign,
  CampaignMode,
  CreatorRow,
  EmailMessage,
  Escalation,
  GmailAccount,
  InboundEmail,
  Invitation,
  InvitationPatch,
  NegotiationEvent,
  NewEmail,
  NewEscalation,
  NewEvent,
} from "../types";

export interface NewCampaignInput {
  name: string;
  file_name: string;
  file_hash: string;
  mode: CampaignMode;
  creators: CreatorRow[];
  warnings: string[];
  reminder_delay_minutes: number;
  final_window_minutes: number;
  invitations: Omit<
    Invitation,
    | "id"
    | "campaign_id"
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
    | "version"
    | "created_at"
    | "updated_at"
  >[];
}

/**
 * One atomic state change. Applied all-or-nothing, and only if the invitation's
 * version still equals expectedVersion (optimistic locking against races/retries).
 * Emails are inserted with ON CONFLICT (idempotency_key) DO NOTHING.
 */
export interface Transition {
  invitationId: string;
  expectedVersion: number;
  patch: InvitationPatch;
  emails: NewEmail[];
  events: NewEvent[];
  escalation?: NewEscalation;
  suppression?: { email: string; reason: string; invitation_id: string };
}

export type NewInbound = Omit<InboundEmail, "id" | "status" | "classification" | "decision" | "error" | "campaign_id" | "invitation_id">;

export interface Repo {
  readonly kind: "supabase" | "memory";

  createCampaign(input: NewCampaignInput): Promise<Campaign>;
  getCampaign(id: string): Promise<Campaign | null>;
  listCampaigns(limit?: number): Promise<Campaign[]>;
  findActiveCampaignByHash(hash: string, mode: CampaignMode): Promise<Campaign | null>;
  /** Conditional update: only applies when the campaign's status equals `whenStatus`. Returns the updated row or null. */
  updateCampaign(id: string, patch: Partial<Campaign>, whenStatus?: Campaign["status"]): Promise<Campaign | null>;
  /** Shift every due timestamp of a campaign earlier by `minutes` (demo fast-forward). */
  shiftCampaignClock(id: string, minutes: number): Promise<void>;

  listInvitations(campaignId: string): Promise<Invitation[]>;
  getInvitation(id: string): Promise<Invitation | null>;
  /** Candidate invitations for an inbound email. */
  findInvitations(q: { messageIds?: string[]; inviteCode?: string; creatorEmail?: string }): Promise<Invitation[]>;
  /** Invitations with work due (outreach pending, reminder due or final window passed) in running campaigns. */
  listDueInvitations(now: string, campaignId?: string): Promise<Invitation[]>;
  applyTransition(t: Transition): Promise<boolean>;

  listEmails(q: { campaignId?: string; invitationId?: string }): Promise<EmailMessage[]>;
  insertEmail(email: NewEmail): Promise<boolean>;
  /** Atomically claim deliverable emails (queued, or failed and due for retry). */
  claimEmails(now: string, limit: number, campaignId?: string): Promise<EmailMessage[]>;
  updateEmail(id: string, patch: Partial<EmailMessage>): Promise<void>;

  insertInbound(rec: NewInbound): Promise<{ inserted: boolean; record: InboundEmail }>;
  updateInbound(id: string, patch: Partial<InboundEmail>): Promise<void>;
  listInbound(q: { campaignId?: string; invitationId?: string; status?: InboundEmail["status"]; limit?: number }): Promise<InboundEmail[]>;

  listEvents(q: { campaignId?: string; invitationId?: string }): Promise<NegotiationEvent[]>;
  listEscalations(q: { campaignId?: string; invitationId?: string }): Promise<Escalation[]>;
  isSuppressed(email: string): Promise<boolean>;

  /** True when an inbound email with this dedupe key was already recorded. */
  hasInbound(dedupeKey: string): Promise<boolean>;
  getGmailAccount(): Promise<GmailAccount | null>;
  saveGmailAccount(account: GmailAccount): Promise<void>;
  updateGmailAccount(patch: Partial<GmailAccount>): Promise<void>;
  /** Server-only key/value settings (e.g. the scheduler key generated inside the database). */
  getSetting(name: string): Promise<string | null>;
  /** Real (non-simulated) emails queued since the given time — for the daily live cap. */
  countLiveEmailsSince(since: string): Promise<number>;
}

export class StoreError extends Error {
  constructor(message: string, readonly code: "NOT_CONFIGURED" | "SCHEMA_MISSING" | "DB_ERROR" = "DB_ERROR") {
    super(message);
  }
}
