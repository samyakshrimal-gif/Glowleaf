import { randomUUID } from "node:crypto";
import type { Campaign, EmailMessage, Escalation, GmailAccount, InboundEmail, Invitation, NegotiationEvent } from "../types";
import { isTerminal } from "../types";
import type { NewCampaignInput, NewInbound, Repo, Transition } from "./types";

const clone = <T>(v: T): T => structuredClone(v);
const nowIso = () => new Date().toISOString();

/**
 * In-memory repository with the same atomic semantics as the Supabase RPCs.
 * Used by the test suite and for local development without a database.
 * Not for production: state is lost when the process stops.
 */
export class MemoryRepo implements Repo {
  readonly kind = "memory" as const;
  campaigns = new Map<string, Campaign>();
  invitations = new Map<string, Invitation>();
  emails = new Map<string, EmailMessage>();
  inbound = new Map<string, InboundEmail>();
  events: NegotiationEvent[] = [];
  escalations: Escalation[] = [];
  suppressions = new Set<string>();
  gmail: GmailAccount | null = null;
  settings = new Map<string, string>();

  async createCampaign(input: NewCampaignInput): Promise<Campaign> {
    const id = randomUUID();
    const ts = nowIso();
    const campaign: Campaign = {
      id,
      name: input.name,
      file_name: input.file_name,
      file_hash: input.file_hash,
      mode: input.mode,
      status: "VALIDATED",
      creator_count: input.creators.length,
      invitation_count: input.invitations.length,
      creators: input.creators,
      warnings: input.warnings,
      reminder_delay_minutes: input.reminder_delay_minutes,
      final_window_minutes: input.final_window_minutes,
      started_at: null,
      completed_at: null,
      summary_queued_at: null,
      created_at: ts,
      updated_at: ts,
    };
    this.campaigns.set(id, campaign);
    for (const i of input.invitations) {
      const inv: Invitation = {
        ...i,
        id: randomUUID(),
        campaign_id: id,
        state: "VALIDATED",
        offered_fee: null,
        requested_fee: null,
        agreed_fee: null,
        reminder_sent: false,
        clarification_used: false,
        max_offer_used: false,
        reply_count: 0,
        escalated: false,
        escalation_reason: null,
        opted_out: false,
        thread_message_ids: [],
        outreach_sent_at: null,
        reminder_due_at: null,
        final_due_at: null,
        last_activity_at: null,
        version: 0,
        created_at: ts,
        updated_at: ts,
      };
      this.invitations.set(inv.id, inv);
    }
    return clone(campaign);
  }

  async getCampaign(id: string) {
    const c = this.campaigns.get(id);
    return c ? clone(c) : null;
  }

  async listCampaigns(limit = 50) {
    return [...this.campaigns.values()].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limit).map(clone);
  }

  async findActiveCampaignByHash(hash: string, mode: Campaign["mode"]) {
    const c = [...this.campaigns.values()].find((x) => x.file_hash === hash && x.mode === mode && x.status !== "COMPLETED");
    return c ? clone(c) : null;
  }

  async updateCampaign(id: string, patch: Partial<Campaign>, whenStatus?: Campaign["status"]) {
    const c = this.campaigns.get(id);
    if (!c || (whenStatus && c.status !== whenStatus)) return null;
    Object.assign(c, patch, { updated_at: nowIso() });
    return clone(c);
  }

  async shiftCampaignClock(id: string, minutes: number) {
    const ms = minutes * 60000;
    const shift = (v: string | null) => (v ? new Date(new Date(v).getTime() - ms).toISOString() : v);
    for (const inv of this.invitations.values()) {
      if (inv.campaign_id !== id) continue;
      inv.reminder_due_at = shift(inv.reminder_due_at);
      inv.final_due_at = shift(inv.final_due_at);
    }
  }

  async listInvitations(campaignId: string) {
    return [...this.invitations.values()].filter((i) => i.campaign_id === campaignId).sort((a, b) => a.position - b.position).map(clone);
  }

  async getInvitation(id: string) {
    const i = this.invitations.get(id);
    return i ? clone(i) : null;
  }

  async findInvitations(q: { messageIds?: string[]; inviteCode?: string; creatorEmail?: string }) {
    const all = [...this.invitations.values()];
    let hits: Invitation[] = [];
    if (q.messageIds?.length) hits = all.filter((i) => i.thread_message_ids.some((m) => q.messageIds!.includes(m)));
    else if (q.inviteCode) hits = all.filter((i) => i.invite_code.toUpperCase() === q.inviteCode!.toUpperCase() && (!q.creatorEmail || i.creator_email === q.creatorEmail));
    else if (q.creatorEmail) hits = all.filter((i) => i.creator_email === q.creatorEmail);
    return hits.sort((a, b) => b.created_at.localeCompare(a.created_at)).map(clone);
  }

  async listDueInvitations(now: string, campaignId?: string) {
    return [...this.invitations.values()]
      .filter((i) => (!campaignId || i.campaign_id === campaignId) && this.campaigns.get(i.campaign_id)?.status === "RUNNING")
      .filter((i) => i.state === "VALIDATED" || (!isTerminal(i.state) && ((i.reminder_due_at !== null && i.reminder_due_at <= now) || (i.final_due_at !== null && i.final_due_at <= now))))
      .sort((a, b) => a.position - b.position)
      .map(clone);
  }

  async applyTransition(t: Transition) {
    const inv = this.invitations.get(t.invitationId);
    if (!inv || inv.version !== t.expectedVersion) return false;
    Object.assign(inv, t.patch, { version: inv.version + 1, updated_at: nowIso() });
    for (const e of t.emails) await this.insertEmail(e);
    for (const ev of t.events) this.events.push({ ...ev, id: randomUUID(), created_at: nowIso() });
    if (t.escalation && !this.escalations.some((e) => e.invitation_id === t.escalation!.invitation_id)) {
      this.escalations.push({ ...t.escalation, id: randomUUID(), created_at: nowIso() });
    }
    if (t.suppression) this.suppressions.add(t.suppression.email.toLowerCase());
    return true;
  }

  async listEmails(q: { campaignId?: string; invitationId?: string }) {
    return [...this.emails.values()]
      .filter((e) => (!q.campaignId || e.campaign_id === q.campaignId) && (!q.invitationId || e.invitation_id === q.invitationId))
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map(clone);
  }

  private seq = 0;
  async insertEmail(e: Parameters<Repo["insertEmail"]>[0]) {
    if ([...this.emails.values()].some((x) => x.idempotency_key === e.idempotency_key)) return false;
    const id = randomUUID();
    // Monotonic created_at keeps insertion order stable within the same millisecond.
    const created = new Date(Date.now() + this.seq++ / 1000).toISOString();
    this.emails.set(id, { ...e, id, status: "queued", provider_id: null, attempts: 0, last_error: null, next_attempt_at: null, created_at: created, sent_at: null });
    return true;
  }

  async claimEmails(now: string, limit: number, campaignId?: string) {
    const due = [...this.emails.values()]
      .filter((e) => (!campaignId || e.campaign_id === campaignId) && (e.status === "queued" || (e.status === "failed" && (!e.next_attempt_at || e.next_attempt_at <= now))))
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .slice(0, limit);
    for (const e of due) e.status = "sending";
    return due.map(clone);
  }

  async updateEmail(id: string, patch: Partial<EmailMessage>) {
    const e = this.emails.get(id);
    if (e) Object.assign(e, patch);
  }

  async insertInbound(rec: NewInbound) {
    const existing = [...this.inbound.values()].find((x) => x.dedupe_key === rec.dedupe_key);
    if (existing) return { inserted: false, record: clone(existing) };
    const full: InboundEmail = { ...rec, id: randomUUID(), status: "received", classification: null, decision: null, error: null, campaign_id: null, invitation_id: null };
    this.inbound.set(full.id, full);
    return { inserted: true, record: clone(full) };
  }

  async updateInbound(id: string, patch: Partial<InboundEmail>) {
    const r = this.inbound.get(id);
    if (r) Object.assign(r, patch);
  }

  async listInbound(q: { campaignId?: string; invitationId?: string; status?: InboundEmail["status"]; limit?: number }) {
    return [...this.inbound.values()]
      .filter((r) => (!q.campaignId || r.campaign_id === q.campaignId) && (!q.invitationId || r.invitation_id === q.invitationId) && (!q.status || r.status === q.status))
      .sort((a, b) => a.received_at.localeCompare(b.received_at))
      .slice(0, q.limit ?? 500)
      .map(clone);
  }

  async listEvents(q: { campaignId?: string; invitationId?: string }) {
    return this.events.filter((e) => (!q.campaignId || e.campaign_id === q.campaignId) && (!q.invitationId || e.invitation_id === q.invitationId)).map(clone);
  }

  async listEscalations(q: { campaignId?: string; invitationId?: string }) {
    return this.escalations.filter((e) => (!q.campaignId || e.campaign_id === q.campaignId) && (!q.invitationId || e.invitation_id === q.invitationId)).map(clone);
  }

  async isSuppressed(email: string) {
    return this.suppressions.has(email.toLowerCase());
  }

  async hasInbound(dedupeKey: string) {
    return [...this.inbound.values()].some((x) => x.dedupe_key === dedupeKey);
  }

  async getGmailAccount() {
    return this.gmail ? clone(this.gmail) : null;
  }

  async saveGmailAccount(account: GmailAccount) {
    this.gmail = clone(account);
  }

  async updateGmailAccount(patch: Partial<GmailAccount>) {
    if (this.gmail) Object.assign(this.gmail, patch);
  }

  async getSetting(name: string) {
    return this.settings.get(name) ?? null;
  }

  async countLiveEmailsSince(since: string) {
    return [...this.emails.values()].filter((e) => e.transport !== "simulated" && e.created_at >= since).length;
  }
}
