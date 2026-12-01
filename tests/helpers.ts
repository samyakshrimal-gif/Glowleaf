import ExcelJS from "exceljs";
import { mergeClassification, type AiOutcome } from "@/lib/ai/merge";
import type { EmailSender, SendResult } from "@/lib/email/senders";
import type { Deps } from "@/lib/services/deps";
import { MemoryRepo } from "@/lib/store/memory";
import type { EmailMessage, Invitation } from "@/lib/types";
import { processInbound, startCampaign, uploadCampaign } from "@/lib/services/workflow";

export type Row = (string | number | Date | null)[];

export const CREATOR_HEADER = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"];
export const INVITE_HEADER = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"];

export function creator(id: string, std = 10000, max = 14000, email?: string): Row {
  return [id, `Creator ${id}`, email ?? `${id.toLowerCase()}@example.com`, "Skincare", std, max];
}

export function invite(id: string, creatorId: string, manager = "manager@example.com"): Row {
  return [id, creatorId, "Glow Serum Launch", "1 Reel and 2 Stories", "2026-12-15", manager];
}

export async function workbook(sheets: Record<string, Row[]>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = wb.addWorksheet(name);
    for (const r of rows) ws.addRow(r);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function standardWorkbook(n: number, opts: { std?: number; max?: number } = {}) {
  const creators: Row[] = [CREATOR_HEADER];
  const invites: Row[] = [INVITE_HEADER];
  for (let i = 1; i <= n; i++) {
    const cid = `C${String(i).padStart(3, "0")}`;
    creators.push(creator(cid, opts.std ?? 10000, opts.max ?? 14000));
    invites.push(invite(`INV-${String(i).padStart(3, "0")}`, cid));
  }
  return workbook({ Creators: creators, Invitations: invites });
}

export class RecordingSender implements EmailSender {
  sent: EmailMessage[] = [];
  fail: null | { error: string; retryable: boolean } = null;
  async send(email: EmailMessage): Promise<SendResult> {
    if (this.fail) return { ok: false, ...this.fail };
    this.sent.push(email);
    return { ok: true, providerId: `test_${email.id}` };
  }
}

export interface TestEnv {
  deps: Deps;
  repo: MemoryRepo;
  sender: RecordingSender;
  clock: { t: number; advance(min: number): void };
  /** Next AI outcome to return; defaults to "unavailable" so the deterministic reader is used. */
  ai: { next: AiOutcome | null; calls: number; throwNext: boolean };
}

export function makeEnv(overrides: Partial<Deps["settings"]> = {}): TestEnv {
  const repo = new MemoryRepo();
  const sender = new RecordingSender();
  const clock = { t: Date.parse("2026-12-01T04:00:00.000Z"), advance(min: number) { this.t += min * 60000; } };
  const ai: TestEnv["ai"] = { next: null, calls: 0, throwNext: false };
  const deps: Deps = {
    repo,
    senders: { simulated: sender, resend: sender, gmail: sender },
    classify: async (inv: Invitation, reply: string, subject: string) => {
      ai.calls++;
      if (ai.throwNext) { ai.throwNext = false; throw new Error("boom"); }
      const outcome = ai.next ?? { ok: false as const, error: "AI disabled in tests" };
      ai.next = null;
      return mergeClassification(reply, subject, inv.offered_fee, outcome);
    },
    now: () => new Date(clock.t),
    settings: {
      reminderDelayMinutes: 60,
      finalWindowMinutes: 120,
      confidenceThreshold: 0.6,
      maxRounds: 6,
      messageIdDomain: "test.local",
      liveTransport: "resend",
      demoMode: true,
      ...overrides,
    },
  };
  return { deps, repo, sender, clock, ai };
}

export async function startedCampaign(env: TestEnv, n = 1, opts: { std?: number; max?: number } = {}) {
  const bytes = await standardWorkbook(n, opts);
  const { campaign } = await uploadCampaign(env.deps, { fileName: "roster.xlsx", bytes, mode: "demo" });
  await startCampaign(env.deps, campaign!.id);
  return campaign!;
}

export async function reply(env: TestEnv, campaignId: string, code: string, text: string, messageId?: string) {
  const inv = (await env.repo.listInvitations(campaignId)).find((i) => i.invite_code === code)!;
  return processInbound(env.deps, {
    provider: "simulated",
    providerMessageId: messageId ?? `<m-${Math.random()}@x>`,
    from: inv.creator_email,
    subject: `Re: [${code}] Glowleaf Creator Collaboration — Glow Serum Launch`,
    text,
    inReplyTo: inv.thread_message_ids.at(-1) ?? null,
    references: inv.thread_message_ids,
  });
}

export async function inv(env: TestEnv, campaignId: string, code: string) {
  return (await env.repo.listInvitations(campaignId)).find((i) => i.invite_code === code)!;
}

export function kinds(env: TestEnv, filter?: (e: EmailMessage) => boolean) {
  return env.sender.sent.filter(filter ?? (() => true)).map((e) => e.kind);
}
