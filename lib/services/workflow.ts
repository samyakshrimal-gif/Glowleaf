import { createHash, randomUUID } from "node:crypto";
import { decideReply, finalDue, reminderDue, type ReplyDecision } from "../engine/negotiate";
import { creatorEmailBody, escalationBody, subjectFor, summaryBody } from "../engine/templates";
import { extractInviteCode, stripQuotedText } from "../ai/heuristics";
import type { Transition } from "../store/types";
import type { Campaign, CampaignMode, Classification, EmailKind, InboundEmail, Invitation, NewEmail, NewEvent } from "../types";
import { isTerminal } from "../types";
import { readWorkbook, WorkbookReadError } from "../workbook/parse";
import { validateWorkbook, type ValidationIssue, type ValidationResult } from "../workbook/validate";
import type { Deps } from "./deps";

export class ServiceError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: unknown) {
    super(message);
  }
}

const iso = (d: Date) => d.toISOString();
const addMinutes = (d: Date, m: number) => new Date(d.getTime() + m * 60000);
const CREATOR_KINDS: EmailKind[] = ["OUTREACH", "REMINDER", "FEE_PROPOSAL", "MAX_COUNTEROFFER", "CLARIFICATION", "CONFIRMATION", "DECLINE_ACK", "FINAL_DECLINE"];
const ONCE_PER_INVITATION: EmailKind[] = ["OUTREACH", "REMINDER", "MAX_COUNTEROFFER", "CLARIFICATION", "CONFIRMATION", "DECLINE_ACK", "FINAL_DECLINE", "ESCALATION"];

function newMessageId(deps: Deps) {
  return `<${randomUUID()}@${deps.settings.messageIdDomain}>`;
}

function transportFor(deps: Deps, mode: CampaignMode) {
  return mode === "demo" ? ("simulated" as const) : (deps.settings.liveTransport ?? "resend");
}

/** Why live email can't be used right now, or null when it can. */
export async function liveEmailProblem(deps: Deps): Promise<string | null> {
  if (deps.settings.liveTransport === "gmail") {
    return (await deps.repo.getGmailAccount()) ? null : "Gmail isn't connected yet. Click “Connect Gmail” and sign in with the allowed Google account.";
  }
  if (deps.settings.liveTransport === "resend") return null;
  return "Live email isn't configured on this deployment (set up Google sign-in for Gmail). Use demo mode.";
}

function event(inv: Invitation, type: string, to: Invitation["state"] | null, detail: Record<string, unknown> = {}): NewEvent {
  return { campaign_id: inv.campaign_id, invitation_id: inv.id, type, from_state: inv.state, to_state: to, detail };
}

/** Builds a threaded email to the creator. */
function creatorEmail(deps: Deps, campaign: Campaign, inv: Invitation, kind: EmailKind, fee: number | null, inReplyTo: string | null, keySuffix: string): NewEmail {
  const messageId = newMessageId(deps);
  const thread = inv.thread_message_ids;
  return {
    campaign_id: campaign.id,
    invitation_id: inv.id,
    kind,
    to_email: inv.creator_email,
    subject: subjectFor(kind, inv),
    text_body: creatorEmailBody(kind, inv, fee),
    message_id: messageId,
    in_reply_to: inReplyTo ?? thread[thread.length - 1] ?? null,
    reference_ids: [...thread, ...(inReplyTo && !thread.includes(inReplyTo) ? [inReplyTo] : [])].slice(-20),
    transport: transportFor(deps, campaign.mode),
    idempotency_key: ONCE_PER_INVITATION.includes(kind) ? `${inv.id}:${kind}` : `${inv.id}:${kind}:${keySuffix}`,
  };
}

// ---------------------------------------------------------------- upload

export interface UploadResult {
  validation: Omit<ValidationResult, "creators" | "invitations"> & { creatorCount: number; invitationCount: number };
  campaign: Campaign | null;
}

export async function uploadCampaign(deps: Deps, input: { fileName: string; bytes: Buffer; mode: CampaignMode }): Promise<UploadResult> {
  if (!/\.xlsx$/i.test(input.fileName)) {
    throw new ServiceError(400, "INVALID_FILE_TYPE", "Only .xlsx Excel workbooks are accepted.");
  }
  let sheets;
  try {
    sheets = await readWorkbook(input.bytes);
  } catch (err) {
    if (err instanceof WorkbookReadError) {
      const issue: ValidationIssue = { code: "UNREADABLE_FILE", message: err.message };
      throw new ServiceError(422, "INVALID_WORKBOOK", err.message, { errors: [issue], warnings: [] });
    }
    throw err;
  }
  const result = validateWorkbook(sheets, iso(deps.now()).slice(0, 10));
  const validation = { ok: result.ok, errors: result.errors, warnings: result.warnings, creatorCount: result.creators.length, invitationCount: result.invitations.length };
  if (!result.ok) {
    throw new ServiceError(422, "INVALID_WORKBOOK", `The workbook has ${result.errors.length} problem(s). Nothing was sent to creators.`, validation);
  }
  if (input.mode === "live") {
    const problem = await liveEmailProblem(deps);
    if (problem) throw new ServiceError(409, "EMAIL_NOT_CONFIGURED", problem);
    const max = deps.settings.liveMaxInvitations ?? 25;
    if (result.invitations.length > max) {
      throw new ServiceError(422, "LIVE_LIMIT_EXCEEDED", `Live campaigns are limited to ${max} invitations per upload (this file has ${result.invitations.length}). Split the roster, or use demo mode.`);
    }
  }
  if (input.mode === "demo" && !deps.settings.demoMode) {
    throw new ServiceError(409, "DEMO_DISABLED", "Demo mode is disabled on this deployment (DEMO_MODE=false).");
  }

  const hash = createHash("sha256").update(input.bytes).digest("hex");
  if (input.mode === "live") {
    // Re-uploading the same file while a live campaign is still running would email creators twice.
    const dup = await deps.repo.findActiveCampaignByHash(hash, "live");
    if (dup) throw new ServiceError(409, "DUPLICATE_UPLOAD", "This exact workbook is already an active live campaign.", { existingCampaignId: dup.id });
  }

  const creatorsById = new Map(result.creators.map((c) => [c.creator_id, c]));
  const names = Array.from(new Set(result.invitations.map((i) => i.campaign)));
  const campaign = await deps.repo.createCampaign({
    name: names.length === 1 ? names[0] : `${names[0]} +${names.length - 1} more`,
    file_name: input.fileName.slice(0, 200),
    file_hash: hash,
    mode: input.mode,
    creators: result.creators,
    warnings: result.warnings.map((w) => w.message),
    reminder_delay_minutes: deps.settings.reminderDelayMinutes,
    final_window_minutes: deps.settings.finalWindowMinutes,
    invitations: result.invitations.map((i, idx) => {
      const c = creatorsById.get(i.creator_id)!;
      return {
        position: idx + 1,
        invite_code: i.invite_id,
        creator_id: c.creator_id,
        creator_name: c.name,
        creator_email: c.email,
        niche: c.niche,
        standard_fee: c.standard_fee,
        max_fee: c.max_fee,
        campaign_name: i.campaign,
        deliverables: i.deliverables,
        post_deadline: i.post_deadline,
        manager_email: i.manager_email,
      };
    }),
  });
  return { validation, campaign };
}

// ---------------------------------------------------------------- start

export async function startCampaign(deps: Deps, campaignId: string, opts: { reminderDelayMinutes?: number; finalWindowMinutes?: number } = {}) {
  const campaign = await deps.repo.getCampaign(campaignId);
  if (!campaign) throw new ServiceError(404, "NOT_FOUND", "Campaign not found.");
  if (campaign.status !== "VALIDATED") throw new ServiceError(409, "ALREADY_STARTED", `Campaign is already ${campaign.status}.`);
  if (campaign.mode === "live") {
    const problem = await liveEmailProblem(deps);
    if (problem) throw new ServiceError(409, "EMAIL_NOT_CONFIGURED", problem);
    const limit = deps.settings.liveDailyEmailLimit ?? 150;
    const sentToday = await deps.repo.countLiveEmailsSince(iso(new Date(deps.now().getTime() - 86400000)));
    if (sentToday + campaign.invitation_count > limit) {
      throw new ServiceError(429, "LIVE_DAILY_LIMIT", `The daily live-email limit (${limit}) would be exceeded (${sentToday} sent in the last 24 hours). Try again later or use demo mode.`);
    }
  }

  const patch: Partial<Campaign> = { status: "RUNNING", started_at: iso(deps.now()) };
  // Accelerated timing is a demo/testing aid only.
  if (campaign.mode === "demo") {
    const r = opts.reminderDelayMinutes ?? campaign.reminder_delay_minutes;
    const f = opts.finalWindowMinutes ?? campaign.final_window_minutes;
    if (!(Number.isFinite(r) && Number.isFinite(f) && r >= 0 && f >= 0)) throw new ServiceError(400, "INVALID_TIMING", "Timing values must be non-negative numbers of minutes.");
    if (f < r) throw new ServiceError(400, "INVALID_TIMING", "The final response window must be at least the reminder delay.");
    patch.reminder_delay_minutes = r;
    patch.final_window_minutes = f;
  }
  const updated = await deps.repo.updateCampaign(campaignId, patch, "VALIDATED");
  if (!updated) throw new ServiceError(409, "ALREADY_STARTED", "Campaign was started by another request.");
  await runDueWork(deps, campaignId);
  return (await deps.repo.getCampaign(campaignId))!;
}

// ---------------------------------------------------------------- scheduler

/** Single entry point for all time-based work. Safe to call repeatedly and concurrently. */
export async function runDueWork(deps: Deps, campaignId?: string) {
  const now = deps.now();
  const nowIso = iso(now);
  const due = await deps.repo.listDueInvitations(nowIso, campaignId);
  const campaigns = new Map<string, Campaign>();
  let outreach = 0, reminders = 0, noResponse = 0;
  for (const inv of due) {
    let campaign = campaigns.get(inv.campaign_id);
    if (!campaign) {
      const c = await deps.repo.getCampaign(inv.campaign_id);
      if (!c) continue;
      campaigns.set(c.id, (campaign = c));
    }
    if (inv.state === "VALIDATED") {
      if (await sendOutreach(deps, campaign, inv, now)) outreach++;
    } else if (reminderDue(inv, nowIso)) {
      // A reminder always precedes the no-response decision for a creator who never replied.
      const email = creatorEmail(deps, campaign, inv, "REMINDER", inv.offered_fee ?? inv.standard_fee, null, "reminder");
      const ok = await deps.repo.applyTransition({
        invitationId: inv.id,
        expectedVersion: inv.version,
        patch: { state: "REMINDER_SENT", reminder_sent: true, last_activity_at: nowIso, thread_message_ids: [...inv.thread_message_ids, email.message_id] },
        emails: [email],
        events: [event(inv, "REMINDER_SENT", "REMINDER_SENT", { reminder_due_at: inv.reminder_due_at })],
      });
      if (ok) reminders++;
    } else if (finalDue(inv, nowIso) && (inv.reminder_sent || inv.reply_count > 0)) {
      const ok = await deps.repo.applyTransition({
        invitationId: inv.id,
        expectedVersion: inv.version,
        patch: { state: "NO_RESPONSE", agreed_fee: null, last_activity_at: nowIso },
        emails: [],
        events: [event(inv, "NO_RESPONSE", "NO_RESPONSE", { reason: inv.reply_count > 0 ? "No reply to our last message before the response window closed." : "No reply after the one reminder." })],
      });
      if (ok) noResponse++;
    }
  }
  const touched = campaignId ? [campaignId] : Array.from(campaigns.keys());
  const delivery = await dispatchOutbox(deps, campaignId);
  for (const id of touched) await checkCompletion(deps, id);
  return { outreach, reminders, noResponse, ...delivery };
}

async function sendOutreach(deps: Deps, campaign: Campaign, inv: Invitation, now: Date) {
  const nowIso = iso(now);
  if (await deps.repo.isSuppressed(inv.creator_email)) {
    return deps.repo.applyTransition({
      invitationId: inv.id,
      expectedVersion: inv.version,
      patch: { state: "DECLINED", opted_out: true, last_activity_at: nowIso },
      emails: [],
      events: [event(inv, "SUPPRESSED", "DECLINED", { reason: "Creator previously opted out of Glowleaf emails; not contacted." })],
    });
  }
  const email = creatorEmail(deps, campaign, inv, "OUTREACH", inv.standard_fee, null, "outreach");
  return deps.repo.applyTransition({
    invitationId: inv.id,
    expectedVersion: inv.version,
    patch: {
      state: "OUTREACH_SENT",
      offered_fee: inv.standard_fee,
      outreach_sent_at: nowIso,
      reminder_due_at: iso(addMinutes(now, campaign.reminder_delay_minutes)),
      final_due_at: iso(addMinutes(now, campaign.final_window_minutes)),
      last_activity_at: nowIso,
      thread_message_ids: [email.message_id],
    },
    emails: [email],
    events: [event(inv, "OUTREACH_SENT", "OUTREACH_SENT", { offered_fee: inv.standard_fee })],
  });
}

// ---------------------------------------------------------------- outbox

export async function dispatchOutbox(deps: Deps, campaignId?: string) {
  let sent = 0, failed = 0, suppressed = 0;
  for (let round = 0; round < 5; round++) {
    const batch = await deps.repo.claimEmails(iso(deps.now()), 50, campaignId);
    if (!batch.length) break;
    for (const e of batch) {
      const attempts = e.attempts + 1;
      if (CREATOR_KINDS.includes(e.kind) && (await deps.repo.isSuppressed(e.to_email))) {
        await deps.repo.updateEmail(e.id, { status: "suppressed", attempts, last_error: "Recipient opted out; not sent." });
        suppressed++;
        continue;
      }
      const res = await deps.senders[e.transport].send(e);
      if (res.ok) {
        await deps.repo.updateEmail(e.id, { status: e.transport === "simulated" ? "simulated" : "sent", provider_id: res.providerId, attempts, sent_at: iso(deps.now()), last_error: null, next_attempt_at: null });
        sent++;
      } else {
        const dead = !res.retryable || attempts >= 5;
        await deps.repo.updateEmail(e.id, {
          status: dead ? "dead" : "failed",
          attempts,
          last_error: res.error.slice(0, 500),
          next_attempt_at: dead ? null : iso(addMinutes(deps.now(), 2 ** attempts)),
        });
        console.error(JSON.stringify({ app: "glowleaf", stage: "email_send", kind: e.kind, attempts, dead, error: res.error }));
        failed++;
      }
    }
  }
  return { sent, failed, suppressed };
}

// ---------------------------------------------------------------- completion & summary

export async function checkCompletion(deps: Deps, campaignId: string) {
  const campaign = await deps.repo.getCampaign(campaignId);
  if (!campaign || campaign.status !== "RUNNING") return false;
  const invitations = await deps.repo.listInvitations(campaignId);
  if (!invitations.length || !invitations.every((i) => isTerminal(i.state))) return false;

  // One summary per brand manager (normally exactly one), each listing that manager's invitations in workbook order.
  const byManager = new Map<string, Invitation[]>();
  for (const i of invitations) byManager.set(i.manager_email, [...(byManager.get(i.manager_email) ?? []), i]);
  for (const [manager, list] of byManager) {
    await deps.repo.insertEmail({
      campaign_id: campaignId,
      invitation_id: null,
      kind: "SUMMARY",
      to_email: manager,
      subject: subjectFor("SUMMARY", list[0]),
      text_body: summaryBody(list),
      message_id: newMessageId(deps),
      in_reply_to: null,
      reference_ids: [],
      transport: transportFor(deps, campaign.mode),
      idempotency_key: `${campaignId}:SUMMARY:${manager}`,
    });
  }
  const ts = iso(deps.now());
  await deps.repo.updateCampaign(campaignId, { status: "COMPLETED", completed_at: ts, summary_queued_at: ts }, "RUNNING");
  await dispatchOutbox(deps, campaignId);
  return true;
}

export function summaryLines(invitations: Invitation[]): string[] {
  return summaryBody(invitations).split("\n").filter(Boolean);
}

// ---------------------------------------------------------------- inbound replies

export interface InboundInput {
  provider: InboundEmail["provider"];
  providerMessageId: string | null;
  from: string;
  subject: string;
  text: string;
  inReplyTo: string | null;
  references: string[];
  receivedAt?: string;
  /** Simulation only: target a specific invitation directly. */
  invitationId?: string;
}

export interface InboundOutcome {
  status: "processed" | "duplicate" | "unmatched" | "ignored" | "failed";
  inboundId: string;
  invitationId: string | null;
  inviteCode: string | null;
  classification: Classification | null;
  decision: Pick<ReplyDecision, "action" | "from" | "to" | "explanation"> | null;
  message: string;
}

function parseAddress(raw: string): string {
  const m = /<([^>]+)>/.exec(raw);
  return (m ? m[1] : raw).trim().toLowerCase();
}

async function matchInvitation(deps: Deps, input: InboundInput, from: string): Promise<{ inv: Invitation | null; reason: string }> {
  if (input.invitationId) {
    const inv = await deps.repo.getInvitation(input.invitationId);
    return inv ? { inv, reason: "explicit invitation id" } : { inv: null, reason: "Invitation id not found." };
  }
  const pick = (list: Invitation[]) => list.find((i) => !isTerminal(i.state) && i.state !== "VALIDATED") ?? list.find((i) => i.state !== "VALIDATED") ?? null;

  const ids = [input.inReplyTo, ...input.references].filter((x): x is string => Boolean(x)).map((x) => x.trim());
  if (ids.length) {
    const byThread = await deps.repo.findInvitations({ messageIds: ids });
    const inv = pick(byThread.filter((i) => i.creator_email === from)) ?? pick(byThread);
    if (inv) return { inv, reason: "email thread headers" };
  }
  const code = extractInviteCode(input.subject) ?? extractInviteCode(input.text);
  if (code) {
    const inv = pick(await deps.repo.findInvitations({ inviteCode: code, creatorEmail: from }));
    if (inv) return { inv, reason: `invite ID ${code} in subject + sender address` };
  }
  const bySender = (await deps.repo.findInvitations({ creatorEmail: from })).filter((i) => !isTerminal(i.state) && i.state !== "VALIDATED");
  if (bySender.length === 1) return { inv: bySender[0], reason: "sender address (single open invitation)" };
  if (bySender.length > 1) return { inv: null, reason: `Sender has ${bySender.length} open invitations and the email has no invite ID or thread headers.` };
  return { inv: null, reason: code ? `No invitation ${code} for sender ${from}.` : "No invite ID, thread headers or known sender address." };
}

export async function processInbound(deps: Deps, input: InboundInput): Promise<InboundOutcome> {
  const from = parseAddress(input.from);
  const dedupeKey = input.providerMessageId
    ? `${input.provider}:${input.providerMessageId.trim()}`
    : `${input.provider}:sha256:${createHash("sha256").update([from, input.subject, input.text, input.inReplyTo ?? "", input.receivedAt ?? ""].join("\u0000")).digest("hex")}`;

  const { inserted, record } = await deps.repo.insertInbound({
    dedupe_key: dedupeKey,
    provider: input.provider,
    provider_message_id: input.providerMessageId,
    from_email: from,
    subject: input.subject.slice(0, 500),
    text_body: input.text.slice(0, 20000),
    in_reply_to: input.inReplyTo,
    reference_ids: input.references.slice(0, 50),
    received_at: input.receivedAt ?? iso(deps.now()),
  });
  const base = { inboundId: record.id, classification: null, decision: null } as const;
  if (!inserted) {
    return { ...base, status: "duplicate", invitationId: record.invitation_id, inviteCode: null, message: "This email was already received; it was not processed again." };
  }

  const { inv, reason } = await matchInvitation(deps, input, from);
  if (!inv) {
    await deps.repo.updateInbound(record.id, { status: "unmatched", error: reason });
    return { ...base, status: "unmatched", invitationId: null, inviteCode: null, message: `Could not match this email to an invitation: ${reason}` };
  }
  const campaign = await deps.repo.getCampaign(inv.campaign_id);
  if (!campaign) throw new ServiceError(404, "NOT_FOUND", "Campaign not found.");
  const link = { campaign_id: campaign.id, invitation_id: inv.id };

  // Never mix simulated and real traffic.
  if ((input.provider === "simulated") !== (campaign.mode === "demo")) {
    const msg = input.provider === "simulated" ? "Simulated replies are only accepted for demo campaigns." : "Real inbound email cannot change a demo campaign.";
    await deps.repo.updateInbound(record.id, { ...link, status: "ignored", error: msg });
    return { ...base, status: "ignored", invitationId: inv.id, inviteCode: inv.invite_code, message: msg };
  }
  if (inv.state === "VALIDATED") {
    const msg = "Outreach has not been sent for this invitation yet; reply ignored.";
    await deps.repo.updateInbound(record.id, { ...link, status: "ignored", error: msg });
    return { ...base, status: "ignored", invitationId: inv.id, inviteCode: inv.invite_code, message: msg };
  }

  let classification: Classification;
  try {
    classification = await deps.classify(inv, input.text, input.subject);
  } catch (err) {
    // The classifier has its own fallback; reaching here is unexpected. Preserve state and log.
    const msg = `Classification failed: ${(err as Error)?.message ?? "unknown error"}`;
    await deps.repo.updateInbound(record.id, { ...link, status: "failed", error: msg.slice(0, 500) });
    return { ...base, status: "failed", invitationId: inv.id, inviteCode: inv.invite_code, message: "The reply could not be classified; invitation state was left unchanged." };
  }

  // Optimistic-locking retry loop: concurrent replies re-decide against the latest state.
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = attempt === 0 ? inv : await deps.repo.getInvitation(inv.id);
    if (!current) break;
    const nowIso = iso(deps.now());
    const decision = decideReply(current, classification, { confidenceThreshold: deps.settings.confidenceThreshold, maxRounds: deps.settings.maxRounds, now: nowIso });
    const t = buildReplyTransition(deps, campaign, current, decision, classification, record, input.providerMessageId);
    if (await deps.repo.applyTransition(t)) {
      const summary = { action: decision.action, from: decision.from, to: decision.to, explanation: decision.explanation };
      await deps.repo.updateInbound(record.id, { ...link, status: decision.action === "IGNORED_TERMINAL" ? "ignored" : "processed", classification, decision: summary });
      await dispatchOutbox(deps, campaign.id);
      await checkCompletion(deps, campaign.id);
      return { ...base, status: decision.action === "IGNORED_TERMINAL" ? "ignored" : "processed", invitationId: inv.id, inviteCode: inv.invite_code, classification, decision: summary, message: decision.explanation };
    }
  }
  await deps.repo.updateInbound(record.id, { ...link, status: "failed", classification, error: "Could not save the state change after several attempts (concurrent updates)." });
  return { ...base, status: "failed", invitationId: inv.id, inviteCode: inv.invite_code, classification, message: "The invitation changed concurrently; please retry." };
}

function buildReplyTransition(
  deps: Deps,
  campaign: Campaign,
  inv: Invitation,
  d: ReplyDecision,
  c: Classification,
  inbound: InboundEmail,
  creatorMessageId: string | null,
): Transition {
  const emails: NewEmail[] = [];
  let thread = inv.thread_message_ids;
  if (d.creatorEmail) {
    // Render with the post-decision fee so the email states the right amount.
    const after: Invitation = { ...inv, ...d.patch, thread_message_ids: thread };
    const e = creatorEmail(deps, campaign, after, d.creatorEmail.kind, d.creatorEmail.fee, creatorMessageId, inbound.id);
    emails.push(e);
    thread = [...thread, e.message_id];
  }
  let escalation: Transition["escalation"];
  if (d.escalation) {
    const quote = c.relevant_quote || stripQuotedText(inbound.text_body).slice(0, 600);
    escalation = {
      campaign_id: campaign.id,
      invitation_id: inv.id,
      reason: d.escalation.reason,
      conditions: d.escalation.conditions,
      creator_quote: quote,
      requested_fee: c.requested_fee,
    };
    const after: Invitation = { ...inv, ...d.patch };
    emails.push({
      campaign_id: campaign.id,
      invitation_id: inv.id,
      kind: "ESCALATION",
      to_email: inv.manager_email,
      subject: subjectFor("ESCALATION", inv),
      text_body: escalationBody(after, escalation),
      message_id: newMessageId(deps),
      in_reply_to: null,
      reference_ids: [],
      transport: transportFor(deps, campaign.mode),
      idempotency_key: `${inv.id}:ESCALATION`,
    });
  }
  return {
    invitationId: inv.id,
    expectedVersion: inv.version,
    patch: { ...d.patch, ...(d.creatorEmail ? { thread_message_ids: thread } : {}) },
    emails,
    events: [
      event(inv, `REPLY_${d.action}`, d.to, {
        inbound_id: inbound.id,
        intent: c.intent,
        acceptance: c.acceptance_status,
        requested_fee: c.requested_fee,
        accepted_fee: c.explicitly_accepted_fee,
        confidence: c.confidence,
        classifier: c.source,
        ai_error: c.ai_error,
        explanation: d.explanation,
      }),
    ],
    escalation,
    suppression: d.suppress ? { email: inv.creator_email, reason: "Creator asked not to be contacted", invitation_id: inv.id } : undefined,
  };
}

// ---------------------------------------------------------------- demo helpers

export async function fastForward(deps: Deps, campaignId: string, minutes: number) {
  const campaign = await deps.repo.getCampaign(campaignId);
  if (!campaign) throw new ServiceError(404, "NOT_FOUND", "Campaign not found.");
  if (campaign.mode !== "demo") throw new ServiceError(409, "NOT_DEMO", "Fast-forward is only available for demo campaigns.");
  if (!(minutes > 0 && minutes <= 60 * 24 * 14)) throw new ServiceError(400, "INVALID_MINUTES", "minutes must be between 0 and 20160.");
  await deps.repo.shiftCampaignClock(campaignId, minutes);
  return runDueWork(deps, campaignId);
}

export async function campaignDetail(deps: Deps, campaignId: string) {
  const campaign = await deps.repo.getCampaign(campaignId);
  if (!campaign) throw new ServiceError(404, "NOT_FOUND", "Campaign not found.");
  const [invitations, emails] = await Promise.all([deps.repo.listInvitations(campaignId), deps.repo.listEmails({ campaignId })]);
  return { campaign, invitations, emails, stats: campaignStats(invitations, emails) };
}

export function campaignStats(invitations: Invitation[], emails: { invitation_id: string | null; status: string }[] = []) {
  const count = (s: Invitation["state"]) => invitations.filter((i) => i.state === s).length;
  const done = invitations.filter((i) => isTerminal(i.state)).length;
  return {
    invitations: invitations.length,
    creators: new Set(invitations.map((i) => i.creator_id)).size,
    confirmed: count("CONFIRMED"),
    declined: count("DECLINED"),
    noResponse: count("NO_RESPONSE"),
    escalated: count("ESCALATED"),
    inProgress: invitations.length - done,
    completed: done,
    progress: invitations.length ? Math.round((done / invitations.length) * 100) : 0,
    confirmedValue: invitations.reduce((s, i) => s + (i.state === "CONFIRMED" ? i.agreed_fee ?? 0 : 0), 0),
    emailsSent: emails.filter((e) => e.status === "sent" || e.status === "simulated").length,
    emailsFailed: emails.filter((e) => e.status === "failed" || e.status === "dead").length,
  };
}
