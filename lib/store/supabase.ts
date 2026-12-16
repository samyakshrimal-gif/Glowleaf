import "server-only";
import { createClient, type PostgrestError, type SupabaseClient } from "@supabase/supabase-js";
import type { Campaign, EmailMessage, Escalation, GmailAccount, InboundEmail, Invitation, NegotiationEvent, NewEmail } from "../types";
import type { NewCampaignInput, NewInbound, Repo, Transition } from "./types";
import { StoreError } from "./types";

const NUMERIC_INV = ["standard_fee", "max_fee", "offered_fee", "requested_fee", "agreed_fee"] as const;

function fail(err: PostgrestError | null, what: string): never {
  const missing = err && (err.code === "42P01" || err.code === "PGRST205" || err.code === "PGRST202" || /does not exist|schema cache/i.test(err.message));
  console.error(JSON.stringify({ app: "glowleaf", stage: "db", what, code: err?.code, message: err?.message }));
  if (missing) throw new StoreError("Database tables are missing. Run supabase/migrations/20261201000000_glowleaf_init.sql in the Supabase SQL editor.", "SCHEMA_MISSING");
  throw new StoreError(`Database error while trying to ${what}.`);
}

function inv(row: Record<string, unknown>): Invitation {
  const out = { ...row } as Record<string, unknown>;
  for (const k of NUMERIC_INV) out[k] = row[k] === null || row[k] === undefined ? null : Number(row[k]);
  out.thread_message_ids = (row.thread_message_ids as string[] | null) ?? [];
  return out as unknown as Invitation;
}

function camp(row: Record<string, unknown>): Campaign {
  return {
    ...(row as unknown as Campaign),
    reminder_delay_minutes: Number(row.reminder_delay_minutes),
    final_window_minutes: Number(row.final_window_minutes),
    creators: (row.creators as Campaign["creators"]) ?? [],
    warnings: (row.warnings as string[]) ?? [],
  };
}

function esc(row: Record<string, unknown>): Escalation {
  return { ...(row as unknown as Escalation), requested_fee: row.requested_fee === null ? null : Number(row.requested_fee) };
}

export class SupabaseRepo implements Repo {
  readonly kind = "supabase" as const;
  private db: SupabaseClient;

  constructor(url: string, serviceRoleKey: string) {
    this.db = createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  async createCampaign(input: NewCampaignInput): Promise<Campaign> {
    const { data, error } = await this.db.rpc("gl_create_campaign", {
      p_campaign: {
        name: input.name,
        file_name: input.file_name,
        file_hash: input.file_hash,
        mode: input.mode,
        creator_count: input.creators.length,
        invitation_count: input.invitations.length,
        creators: input.creators,
        warnings: input.warnings,
        reminder_delay_minutes: input.reminder_delay_minutes,
        final_window_minutes: input.final_window_minutes,
      },
      p_invitations: input.invitations,
    });
    if (error) fail(error, "create the campaign");
    const c = await this.getCampaign(data as string);
    if (!c) throw new StoreError("Campaign was created but could not be read back.");
    return c;
  }

  async getCampaign(id: string) {
    const { data, error } = await this.db.from("gl_campaigns").select("*").eq("id", id).maybeSingle();
    if (error) {
      if (error.code === "22P02") return null; // not a uuid
      fail(error, "load the campaign");
    }
    return data ? camp(data) : null;
  }

  async listCampaigns(limit = 50) {
    const { data, error } = await this.db.from("gl_campaigns").select("*").order("created_at", { ascending: false }).limit(limit);
    if (error) fail(error, "list campaigns");
    return (data ?? []).map(camp);
  }

  async findActiveCampaignByHash(hash: string, mode: Campaign["mode"]) {
    const { data, error } = await this.db.from("gl_campaigns").select("*").eq("file_hash", hash).eq("mode", mode).neq("status", "COMPLETED").limit(1);
    if (error) fail(error, "check for duplicate uploads");
    return data?.[0] ? camp(data[0]) : null;
  }

  async updateCampaign(id: string, patch: Partial<Campaign>, whenStatus?: Campaign["status"]) {
    let q = this.db.from("gl_campaigns").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
    if (whenStatus) q = q.eq("status", whenStatus);
    const { data, error } = await q.select("*");
    if (error) fail(error, "update the campaign");
    return data?.[0] ? camp(data[0]) : null;
  }

  async shiftCampaignClock(id: string, minutes: number) {
    const { error } = await this.db.rpc("gl_shift_campaign_clock", { p_campaign_id: id, p_minutes: minutes });
    if (error) fail(error, "fast-forward the campaign clock");
  }

  async listInvitations(campaignId: string) {
    const { data, error } = await this.db.from("gl_invitations").select("*").eq("campaign_id", campaignId).order("position");
    if (error) fail(error, "list invitations");
    return (data ?? []).map(inv);
  }

  async getInvitation(id: string) {
    const { data, error } = await this.db.from("gl_invitations").select("*").eq("id", id).maybeSingle();
    if (error) {
      if (error.code === "22P02") return null;
      fail(error, "load the invitation");
    }
    return data ? inv(data) : null;
  }

  async findInvitations(q: { messageIds?: string[]; inviteCode?: string; creatorEmail?: string }) {
    let query = this.db.from("gl_invitations").select("*");
    if (q.messageIds?.length) query = query.overlaps("thread_message_ids", q.messageIds);
    else if (q.inviteCode) {
      query = query.ilike("invite_code", q.inviteCode.replace(/[%_\\]/g, "\\$&"));
      if (q.creatorEmail) query = query.eq("creator_email", q.creatorEmail);
    } else if (q.creatorEmail) query = query.eq("creator_email", q.creatorEmail);
    else return [];
    const { data, error } = await query.order("created_at", { ascending: false }).limit(50);
    if (error) fail(error, "match the inbound email");
    return (data ?? []).map(inv);
  }

  async listDueInvitations(now: string, campaignId?: string) {
    let cq = this.db.from("gl_campaigns").select("id").eq("status", "RUNNING");
    if (campaignId) cq = cq.eq("id", campaignId);
    const { data: camps, error: cerr } = await cq.limit(200);
    if (cerr) fail(cerr, "find running campaigns");
    const ids = (camps ?? []).map((c) => c.id as string);
    if (!ids.length) return [];
    const { data, error } = await this.db
      .from("gl_invitations")
      .select("*")
      .in("campaign_id", ids)
      .not("state", "in", "(CONFIRMED,DECLINED,NO_RESPONSE,ESCALATED)")
      .or(`state.eq.VALIDATED,reminder_due_at.lte."${now}",final_due_at.lte."${now}"`)
      .order("position")
      .limit(500);
    if (error) fail(error, "find due invitations");
    return (data ?? []).map(inv);
  }

  async applyTransition(t: Transition) {
    const { data, error } = await this.db.rpc("gl_apply_transition", {
      p_invitation_id: t.invitationId,
      p_expected_version: t.expectedVersion,
      p_patch: t.patch,
      p_emails: t.emails,
      p_events: t.events,
      p_escalation: t.escalation ?? null,
      p_suppression: t.suppression ?? null,
    });
    if (error) fail(error, "save the invitation state");
    return data === true;
  }

  async listEmails(q: { campaignId?: string; invitationId?: string }) {
    let query = this.db.from("gl_email_messages").select("*");
    if (q.campaignId) query = query.eq("campaign_id", q.campaignId);
    if (q.invitationId) query = query.eq("invitation_id", q.invitationId);
    const { data, error } = await query.order("created_at").limit(2000);
    if (error) fail(error, "list emails");
    return (data ?? []) as EmailMessage[];
  }

  async insertEmail(email: NewEmail) {
    const { data, error } = await this.db.from("gl_email_messages").upsert(email, { onConflict: "idempotency_key", ignoreDuplicates: true }).select("id");
    if (error) fail(error, "queue an email");
    return (data ?? []).length > 0;
  }

  async claimEmails(now: string, limit: number, campaignId?: string) {
    const { data, error } = await this.db.rpc("gl_claim_emails", { p_now: now, p_limit: limit, p_campaign_id: campaignId ?? null });
    if (error) fail(error, "claim queued emails");
    return ((data ?? []) as EmailMessage[]).sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  async updateEmail(id: string, patch: Partial<EmailMessage>) {
    const { error } = await this.db.from("gl_email_messages").update(patch).eq("id", id);
    if (error) fail(error, "update an email");
  }

  async insertInbound(rec: NewInbound) {
    const { data, error } = await this.db.from("gl_inbound_emails").upsert(rec, { onConflict: "dedupe_key", ignoreDuplicates: true }).select("*");
    if (error) fail(error, "record the inbound email");
    if (data && data.length) return { inserted: true, record: data[0] as InboundEmail };
    const { data: existing, error: e2 } = await this.db.from("gl_inbound_emails").select("*").eq("dedupe_key", rec.dedupe_key).single();
    if (e2) fail(e2, "load the existing inbound email");
    return { inserted: false, record: existing as InboundEmail };
  }

  async updateInbound(id: string, patch: Partial<InboundEmail>) {
    const { error } = await this.db.from("gl_inbound_emails").update(patch).eq("id", id);
    if (error) fail(error, "update the inbound email");
  }

  async listInbound(q: { campaignId?: string; invitationId?: string; status?: InboundEmail["status"]; limit?: number }) {
    let query = this.db.from("gl_inbound_emails").select("*");
    if (q.campaignId) query = query.eq("campaign_id", q.campaignId);
    if (q.invitationId) query = query.eq("invitation_id", q.invitationId);
    if (q.status) query = query.eq("status", q.status);
    const { data, error } = await query.order("received_at").limit(q.limit ?? 500);
    if (error) fail(error, "list inbound emails");
    return (data ?? []) as InboundEmail[];
  }

  async listEvents(q: { campaignId?: string; invitationId?: string }) {
    let query = this.db.from("gl_negotiation_events").select("*");
    if (q.campaignId) query = query.eq("campaign_id", q.campaignId);
    if (q.invitationId) query = query.eq("invitation_id", q.invitationId);
    const { data, error } = await query.order("created_at").limit(2000);
    if (error) fail(error, "list negotiation events");
    return (data ?? []) as NegotiationEvent[];
  }

  async listEscalations(q: { campaignId?: string; invitationId?: string }) {
    let query = this.db.from("gl_escalations").select("*");
    if (q.campaignId) query = query.eq("campaign_id", q.campaignId);
    if (q.invitationId) query = query.eq("invitation_id", q.invitationId);
    const { data, error } = await query.order("created_at");
    if (error) fail(error, "list escalations");
    return (data ?? []).map(esc);
  }

  async isSuppressed(email: string) {
    const { data, error } = await this.db.from("gl_email_suppressions").select("email").eq("email", email.toLowerCase()).maybeSingle();
    if (error) fail(error, "check the suppression list");
    return Boolean(data);
  }

  async hasInbound(dedupeKey: string) {
    const { data, error } = await this.db.from("gl_inbound_emails").select("id").eq("dedupe_key", dedupeKey).limit(1);
    if (error) fail(error, "check inbound email");
    return (data ?? []).length > 0;
  }

  async getGmailAccount() {
    const { data, error } = await this.db.from("gl_gmail_account").select("*").eq("id", "default").maybeSingle();
    if (error) fail(error, "load the Gmail connection");
    if (!data) return null;
    const { id: _id, ...rest } = data as GmailAccount & { id: string };
    void _id;
    return rest as GmailAccount;
  }

  async saveGmailAccount(account: GmailAccount) {
    const { error } = await this.db.from("gl_gmail_account").upsert({ id: "default", ...account }, { onConflict: "id" });
    if (error) fail(error, "save the Gmail connection");
  }

  async updateGmailAccount(patch: Partial<GmailAccount>) {
    const { error } = await this.db.from("gl_gmail_account").update(patch).eq("id", "default");
    if (error) fail(error, "update the Gmail connection");
  }

  async getSetting(name: string) {
    const { data, error } = await this.db.from("gl_settings").select("value").eq("name", name).maybeSingle();
    if (error) {
      if (error.code === "42P01" || error.code === "PGRST205") return null; // table not created yet
      fail(error, "read a setting");
    }
    return (data?.value as string | undefined) ?? null;
  }

  async countLiveEmailsSince(since: string) {
    const { count, error } = await this.db.from("gl_email_messages").select("id", { count: "exact", head: true }).neq("transport", "simulated").gte("created_at", since);
    if (error) fail(error, "count live emails");
    return count ?? 0;
  }
}
