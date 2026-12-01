import { describe, expect, it } from "vitest";
import { checkCompletion, dispatchOutbox, runDueWork, startCampaign, summaryLines, uploadCampaign } from "@/lib/services/workflow";
import { summaryBody } from "@/lib/engine/templates";
import { inv, kinds, makeEnv, reply, standardWorkbook, startedCampaign } from "./helpers";

describe("no-response flow", () => {
  it("no reminder before the delay; exactly one reminder; NO_RESPONSE after window; nothing after", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    env.clock.advance(59);
    await runDueWork(env.deps);
    expect(kinds(env)).toEqual(["OUTREACH"]);
    env.clock.advance(1);
    await runDueWork(env.deps);
    await runDueWork(env.deps);
    expect(kinds(env)).toEqual(["OUTREACH", "REMINDER"]);
    expect((await inv(env, c.id, "INV-001")).state).toBe("REMINDER_SENT");
    env.clock.advance(59);
    await runDueWork(env.deps);
    expect((await inv(env, c.id, "INV-001")).state).toBe("REMINDER_SENT");
    env.clock.advance(1);
    await runDueWork(env.deps);
    expect((await inv(env, c.id, "INV-001")).state).toBe("NO_RESPONSE");
    expect(kinds(env)).toEqual(["OUTREACH", "REMINDER", "SUMMARY"]);
    env.clock.advance(1000);
    await runDueWork(env.deps);
    await reply(env, c.id, "INV-001", "Sorry for the delay — yes!");
    expect(kinds(env)).toEqual(["OUTREACH", "REMINDER", "SUMMARY"]);
    expect((await inv(env, c.id, "INV-001")).state).toBe("NO_RESPONSE");
  });

  it("a reply after the reminder is processed normally", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    env.clock.advance(61);
    await runDueWork(env.deps);
    await reply(env, c.id, "INV-001", "Yes, happy to collaborate.");
    expect(await inv(env, c.id, "INV-001")).toMatchObject({ state: "CONFIRMED", agreed_fee: 10000 });
  });

  it("a creator who replied but went silent is closed as NO_RESPONSE at the window, without a reminder", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    await reply(env, c.id, "INV-001", "My rate is ₹12,000.");
    env.clock.advance(121);
    await runDueWork(env.deps);
    expect((await inv(env, c.id, "INV-001")).state).toBe("NO_RESPONSE");
    expect(kinds(env)).not.toContain("REMINDER");
  });

  it("demo fast-forward and custom timings drive the same scheduler", async () => {
    const env = makeEnv();
    const { campaign } = await uploadCampaign(env.deps, { fileName: "r.xlsx", bytes: await standardWorkbook(1), mode: "demo" });
    await startCampaign(env.deps, campaign!.id, { reminderDelayMinutes: 1, finalWindowMinutes: 2 });
    env.clock.advance(1);
    await runDueWork(env.deps);
    env.clock.advance(1);
    await runDueWork(env.deps);
    expect((await inv(env, campaign!.id, "INV-001")).state).toBe("NO_RESPONSE");
  });

  it("start is idempotent: a second start is rejected and sends nothing", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env, 3);
    await expect(startCampaign(env.deps, c.id)).rejects.toMatchObject({ status: 409 });
    expect(kinds(env).filter((k) => k === "OUTREACH")).toHaveLength(3);
  });
});

describe("summary", () => {
  it("mixed outcomes: one line per invitation, original order, correct fees, sent once", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env, 4);
    await reply(env, c.id, "INV-004", "I need category exclusivity.");
    await reply(env, c.id, "INV-002", "Not interested, sorry.");
    await reply(env, c.id, "INV-001", "My usual rate is ₹12,000.");
    await reply(env, c.id, "INV-001", "Yes, confirmed at 12000.");
    env.clock.advance(60);
    await runDueWork(env.deps);
    env.clock.advance(60);
    await runDueWork(env.deps);
    await runDueWork(env.deps);
    await checkCompletion(env.deps, c.id);

    const summaries = env.sender.sent.filter((e) => e.kind === "SUMMARY");
    expect(summaries).toHaveLength(1);
    expect(summaries[0].subject).toBe("Creator outreach summary");
    expect(summaries[0].to_email).toBe("manager@example.com");
    expect(summaries[0].text_body).toBe(["INV-001 | CONFIRMED | 12000", "INV-002 | DECLINED | -", "INV-003 | NO_RESPONSE | -", "INV-004 | ESCALATED | -"].join("\n"));
    expect((await env.repo.getCampaign(c.id))!.status).toBe("COMPLETED");
  });

  it("is not sent while invitations are still in progress", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env, 2);
    await reply(env, c.id, "INV-001", "Yes, sounds good!");
    expect(kinds(env)).not.toContain("SUMMARY");
    await reply(env, c.id, "INV-002", "Yes, happy to!");
    expect(env.sender.sent.filter((e) => e.kind === "SUMMARY")[0].text_body).toBe("INV-001 | CONFIRMED | 10000\nINV-002 | CONFIRMED | 10000");
  });

  it("all declined / all escalated", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env, 2);
    await reply(env, c.id, "INV-001", "No thanks.");
    await reply(env, c.id, "INV-002", "Not interested.");
    expect(env.sender.sent.find((e) => e.kind === "SUMMARY")!.text_body).toBe("INV-001 | DECLINED | -\nINV-002 | DECLINED | -");

    const env2 = makeEnv();
    const c2 = await startedCampaign(env2, 2);
    await reply(env2, c2.id, "INV-001", "I need exclusivity.");
    await reply(env2, c2.id, "INV-002", "I want usage rights for paid ads.");
    expect(env2.sender.sent.find((e) => e.kind === "SUMMARY")!.text_body).toBe("INV-001 | ESCALATED | -\nINV-002 | ESCALATED | -");
    expect(env2.sender.sent.filter((e) => e.kind === "ESCALATION").map((e) => e.subject)).toEqual(["ESCALATION [INV-001]", "ESCALATION [INV-002]"]);
  });

  it("15 invitations: none missing, none duplicated, summary exactly once across repeated ticks", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env, 15);
    for (let i = 0; i < 6; i++) { env.clock.advance(30); await runDueWork(env.deps); }
    for (let i = 0; i < 3; i++) await checkCompletion(env.deps, c.id);
    const s = env.sender.sent.filter((e) => e.kind === "SUMMARY");
    expect(s).toHaveLength(1);
    const lines = s[0].text_body.split("\n");
    expect(lines).toHaveLength(15);
    expect(new Set(lines.map((l) => l.split(" | ")[0])).size).toBe(15);
    expect(lines.every((l) => /^INV-\d{3} \| NO_RESPONSE \| -$/.test(l))).toBe(true);
    expect(summaryLines(await env.repo.listInvitations(c.id))).toEqual(lines);
  });

  it("fee formatting: integers without separators, decimals kept", () => {
    expect(summaryBody([{ invite_code: "A", state: "CONFIRMED", agreed_fee: 12000, position: 2 }, { invite_code: "B", state: "ESCALATED", agreed_fee: null, position: 1 }])).toBe("B | ESCALATED | -\nA | CONFIRMED | 12000");
    expect(summaryBody([{ invite_code: "A", state: "CONFIRMED", agreed_fee: 12500.5, position: 1 }])).toBe("A | CONFIRMED | 12500.5");
  });

  it("every invitation email subject starts with [INVITE-ID]; escalation/summary use exact subjects", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env, 3);
    await reply(env, c.id, "INV-001", "I charge 20000");
    await reply(env, c.id, "INV-002", "Need exclusivity");
    await reply(env, c.id, "INV-003", "hmm");
    for (const e of env.sender.sent) {
      if (e.kind === "ESCALATION") expect(e.subject).toMatch(/^ESCALATION \[INV-\d{3}\]$/);
      else if (e.kind === "SUMMARY") expect(e.subject).toBe("Creator outreach summary");
      else expect(e.subject).toMatch(/^\[INV-\d{3}\] /);
    }
  });
});

describe("email delivery", () => {
  it("provider failure: outreach stays queued for retry, retried later, never duplicated", async () => {
    const env = makeEnv();
    env.sender.fail = { error: "Resend 503", retryable: true };
    const c = await startedCampaign(env, 1);
    let emails = await env.repo.listEmails({ campaignId: c.id });
    expect(emails[0]).toMatchObject({ status: "failed", attempts: 1 });
    expect(env.sender.sent).toHaveLength(0);
    env.sender.fail = null;
    await dispatchOutbox(env.deps); // not yet due for retry
    expect(env.sender.sent).toHaveLength(0);
    env.clock.advance(3);
    await dispatchOutbox(env.deps);
    await dispatchOutbox(env.deps);
    emails = await env.repo.listEmails({ campaignId: c.id });
    expect(emails[0]).toMatchObject({ status: "simulated", attempts: 2 });
    expect(env.sender.sent).toHaveLength(1);
  });

  it("non-retryable failure is marked dead and surfaced, not reported as sent", async () => {
    const env = makeEnv();
    env.sender.fail = { error: "invalid from address", retryable: false };
    const c = await startedCampaign(env, 1);
    const [e] = await env.repo.listEmails({ campaignId: c.id });
    expect(e.status).toBe("dead");
    expect(e.last_error).toContain("invalid from");
    expect(e.sent_at).toBeNull();
  });

  it("an email queued before an opt-out is suppressed at send time", async () => {
    const env = makeEnv();
    env.sender.fail = { error: "temporary", retryable: true };
    const c = await startedCampaign(env, 1);
    env.sender.fail = null;
    await reply(env, c.id, "INV-001", "Unsubscribe me please, do not contact me again.");
    env.clock.advance(5);
    await dispatchOutbox(env.deps);
    const out = await env.repo.listEmails({ campaignId: c.id });
    expect(out.find((e) => e.kind === "OUTREACH")!.status).toBe("suppressed");
    expect(env.sender.sent.filter((e) => e.to_email === "c001@example.com")).toHaveLength(0);
  });

  it("emails thread: follow-ups carry In-Reply-To and References", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env, 1);
    await reply(env, c.id, "INV-001", "My rate is ₹12,000.", "<creator-1@x>");
    const [outreach, proposal] = env.sender.sent;
    expect(proposal.in_reply_to).toBe("<creator-1@x>");
    expect(proposal.reference_ids).toContain(outreach.message_id);
  });
});
