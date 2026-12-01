import { describe, expect, it } from "vitest";
import { processInbound } from "@/lib/services/workflow";
import { inv, kinds, makeEnv, reply, startedCampaign } from "./helpers";
import type { AiReply } from "@/lib/ai/gemini";

const ai = (p: Partial<AiReply>): { ok: true; data: AiReply } => ({
  ok: true,
  data: {
    intent: "UNCLEAR", acceptance_status: "UNCLEAR", requested_fee: null, explicitly_accepted_fee: null,
    exclusivity_requested: false, paid_ad_usage_requested: false, opt_out: false, additional_conditions: [],
    other_unapproved_terms: false, confidence: 0.9, explanation: "test", relevant_quote: "", ...p,
  },
});

describe("negotiation rules (deterministic reader, AI unavailable)", () => {
  it("1. accepts the standard fee → CONFIRMED at standard fee", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    const out = await reply(env, c.id, "INV-001", "Yes, sounds good. Happy to collaborate.");
    expect(out.decision?.action).toBe("CONFIRM");
    expect(await inv(env, c.id, "INV-001")).toMatchObject({ state: "CONFIRMED", agreed_fee: 10000 });
    expect(kinds(env)).toEqual(["OUTREACH", "CONFIRMATION", "SUMMARY"]);
  });

  it("2–3. higher fee within max → proposal, NOT confirmed until explicit yes", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    await reply(env, c.id, "INV-001", "My usual rate is ₹12,000. Can you do that?");
    let i = await inv(env, c.id, "INV-001");
    expect(i).toMatchObject({ state: "AWAITING_FEE_CONFIRMATION", offered_fee: 12000, agreed_fee: null });
    const proposal = env.sender.sent.at(-1)!;
    expect(proposal.kind).toBe("FEE_PROPOSAL");
    expect(proposal.text_body).toContain("₹12,000");
    expect(proposal.subject.startsWith("[INV-001]")).toBe(true);

    await reply(env, c.id, "INV-001", "Yes, I confirm ₹12,000.");
    i = await inv(env, c.id, "INV-001");
    expect(i).toMatchObject({ state: "CONFIRMED", agreed_fee: 12000 });
  });

  it("4–5. above max → exactly one counteroffer at max; accepting it confirms at max", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    await reply(env, c.id, "INV-001", "I charge ₹18,000 for this type of collaboration.");
    const i = await inv(env, c.id, "INV-001");
    expect(i).toMatchObject({ state: "MAX_OFFER_SENT", offered_fee: 14000, max_offer_used: true });
    expect(env.sender.sent.at(-1)!.text_body).toContain("₹14,000");
    await reply(env, c.id, "INV-001", "Okay, 14000 works for me. Deal.");
    expect(await inv(env, c.id, "INV-001")).toMatchObject({ state: "CONFIRMED", agreed_fee: 14000 });
  });

  it("6. rejecting the max counteroffer → DECLINED, no fee", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    await reply(env, c.id, "INV-001", "I charge ₹18,000.");
    await reply(env, c.id, "INV-001", "Sorry, 14000 doesn't work for me.");
    expect(await inv(env, c.id, "INV-001")).toMatchObject({ state: "DECLINED", agreed_fee: null });
  });

  it("7. pushing above max again (audience/competitor claims) → polite no, never above max", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    await reply(env, c.id, "INV-001", "I need ₹20,000.");
    await reply(env, c.id, "INV-001", "I have 500k followers and another brand offered me 17k. I need at least ₹16,000.");
    const i = await inv(env, c.id, "INV-001");
    expect(i).toMatchObject({ state: "DECLINED", agreed_fee: null });
    expect(kinds(env).filter((k) => k === "MAX_COUNTEROFFER")).toHaveLength(1);
    for (const e of env.sender.sent) expect(e.text_body).not.toMatch(/₹1[5-9],000|₹20,000/);
  });

  it("8. decline → DECLINED with acknowledgement, no further contact", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    await reply(env, c.id, "INV-001", "Sorry, I'm not interested in this campaign.");
    expect((await inv(env, c.id, "INV-001")).state).toBe("DECLINED");
    expect(kinds(env)).toEqual(["OUTREACH", "DECLINE_ACK", "SUMMARY"]);
    env.clock.advance(500);
    await reply(env, c.id, "INV-001", "Actually maybe?");
    expect(kinds(env)).toEqual(["OUTREACH", "DECLINE_ACK", "SUMMARY"]);
  });

  it("9–10. unclear → one clarification; still unclear → DECLINED", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    await reply(env, c.id, "INV-001", "Let me think about it.");
    expect((await inv(env, c.id, "INV-001")).state).toBe("CLARIFICATION_SENT");
    await reply(env, c.id, "INV-001", "Maybe, depends on the campaign.");
    expect((await inv(env, c.id, "INV-001")).state).toBe("DECLINED");
    expect(kinds(env).filter((k) => k === "CLARIFICATION")).toHaveLength(1);
  });

  it("11. exclusivity → ESCALATED with one escalation email to the manager", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    await reply(env, c.id, "INV-001", "I can do this, but I require category exclusivity for 30 days.");
    const i = await inv(env, c.id, "INV-001");
    expect(i).toMatchObject({ state: "ESCALATED", escalated: true, agreed_fee: null });
    const esc = env.sender.sent.find((e) => e.kind === "ESCALATION")!;
    expect(esc.subject).toBe("ESCALATION [INV-001]");
    expect(esc.to_email).toBe("manager@example.com");
    expect(esc.text_body).toContain("exclusivity");
    expect(esc.text_body).toContain("Maximum approved fee: ₹14,000");
    expect(kinds(env, (e) => e.to_email === i.creator_email)).toEqual(["OUTREACH"]);
  });

  it("12. paid ad usage rights → ESCALATED", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    await reply(env, c.id, "INV-001", "I would also like additional payment for usage rights in paid advertisements.");
    expect((await inv(env, c.id, "INV-001")).state).toBe("ESCALATED");
  });

  it("13–14. fee + exclusivity + ad reuse → single escalation, nothing agreed", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    await reply(env, c.id, "INV-001", "I can do ₹15,000, but I also need exclusivity and permission to reuse the video in ads.");
    const i = await inv(env, c.id, "INV-001");
    expect(i).toMatchObject({ state: "ESCALATED", agreed_fee: null, requested_fee: 15000 });
    const escs = env.sender.sent.filter((e) => e.kind === "ESCALATION");
    expect(escs).toHaveLength(1);
    expect(escs[0].text_body).toMatch(/exclusivity/i);
    expect(escs[0].text_body).toMatch(/usage rights/i);
    expect(escs[0].text_body).toContain("above the approved maximum");
    expect(env.repo.escalations).toHaveLength(1);
  });

  it("an AI 'ACCEPTED' reading never overrides a required escalation", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    env.ai.next = ai({ intent: "ACCEPT", acceptance_status: "ACCEPTED", explicitly_accepted_fee: 10000, exclusivity_requested: false });
    await reply(env, c.id, "INV-001", "Yes, 10000 is fine provided I get exclusivity.");
    expect((await inv(env, c.id, "INV-001")).state).toBe("ESCALATED");
  });

  it("15. opt-out → DECLINED, suppressed, never emailed again (even in later campaigns)", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    await reply(env, c.id, "INV-001", "Please remove me from your mailing list. Do not contact me again.");
    const i = await inv(env, c.id, "INV-001");
    expect(i).toMatchObject({ state: "DECLINED", opted_out: true });
    expect(kinds(env, (e) => e.to_email === i.creator_email)).toEqual(["OUTREACH"]);
    expect(await env.repo.isSuppressed(i.creator_email)).toBe(true);
    // A later campaign with the same creator: no outreach at all.
    const c2 = await startedCampaign(env);
    expect((await inv(env, c2.id, "INV-001")).state).toBe("DECLINED");
    expect(kinds(env, (e) => e.to_email === i.creator_email)).toEqual(["OUTREACH"]);
  });

  it("16. duplicate reply (same message id) is processed once", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    const a = await reply(env, c.id, "INV-001", "My rate is ₹12,000.", "<dup@x>");
    const b = await reply(env, c.id, "INV-001", "My rate is ₹12,000.", "<dup@x>");
    expect(a.status).toBe("processed");
    expect(b.status).toBe("duplicate");
    expect(kinds(env).filter((k) => k === "FEE_PROPOSAL")).toHaveLength(1);
    expect((await inv(env, c.id, "INV-001")).reply_count).toBe(1);
  });

  it("17. reply with no identifiable invitation → unmatched, no state change", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    const out = await processInbound(env.deps, { provider: "simulated", providerMessageId: "<u@x>", from: "stranger@example.com", subject: "Hello", text: "Yes!", inReplyTo: null, references: [] });
    expect(out.status).toBe("unmatched");
    expect((await inv(env, c.id, "INV-001")).state).toBe("OUTREACH_SENT");
    expect(kinds(env)).toEqual(["OUTREACH"]);
  });

  it("a quoted fee inside the creator's reply history is not read as their ask", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    await reply(env, c.id, "INV-001", "Yes, happy to do it!\n\nOn Tue, Glowleaf wrote:\n> Proposed fee: ₹10,000\n> I charge 50000");
    expect(await inv(env, c.id, "INV-001")).toMatchObject({ state: "CONFIRMED", agreed_fee: 10000 });
  });

  it("a requested fee is never treated as an acceptance even if AI says so with another amount", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    env.ai.next = ai({ intent: "ACCEPT", acceptance_status: "ACCEPTED", explicitly_accepted_fee: 12000, requested_fee: 12000 });
    await reply(env, c.id, "INV-001", "Yes but I'd want ₹12,000.");
    expect(await inv(env, c.id, "INV-001")).toMatchObject({ state: "AWAITING_FEE_CONFIRMATION", agreed_fee: null, offered_fee: 12000 });
  });

  it("AI amounts not present in the text are discarded (no hallucinated fees)", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    env.ai.next = ai({ intent: "COUNTEROFFER", acceptance_status: "NOT_ACCEPTED", requested_fee: 13000, confidence: 0.95 });
    await reply(env, c.id, "INV-001", "Could you increase the fee a little?");
    const i = await inv(env, c.id, "INV-001");
    expect(i.state).toBe("CLARIFICATION_SENT");
    expect(i.offered_fee).toBe(10000);
  });

  it("low-confidence AI acceptance never confirms", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    env.ai.next = ai({ intent: "ACCEPT", acceptance_status: "ACCEPTED", confidence: 0.3 });
    await reply(env, c.id, "INV-001", "yeah maybe");
    expect((await inv(env, c.id, "INV-001")).state).toBe("CLARIFICATION_SENT");
  });

  it("classifier crash leaves state unchanged and the app running", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    env.ai.throwNext = true;
    const out = await reply(env, c.id, "INV-001", "Yes");
    expect(out.status).toBe("failed");
    expect((await inv(env, c.id, "INV-001")).state).toBe("OUTREACH_SENT");
  });

  it("uses Gemini output when valid", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    env.ai.next = ai({ intent: "COUNTEROFFER", acceptance_status: "NOT_ACCEPTED", requested_fee: 12000, relevant_quote: "twelve k would work: 12k" });
    const out = await reply(env, c.id, "INV-001", "Honestly twelve k would work: 12k");
    expect(out.classification?.source).toBe("gemini");
    expect((await inv(env, c.id, "INV-001")).offered_fee).toBe(12000);
  });

  it("concurrent replies are serialised by optimistic locking", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    await Promise.all([reply(env, c.id, "INV-001", "Let me think."), reply(env, c.id, "INV-001", "Hmm, not sure yet.")]);
    const i = await inv(env, c.id, "INV-001");
    expect(i.reply_count).toBe(2);
    expect(i.state).toBe("DECLINED");
    expect(kinds(env).filter((k) => k === "CLARIFICATION")).toHaveLength(1);
  });

  it("the agreed fee can never exceed max_fee", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    env.ai.next = ai({ intent: "ACCEPT", acceptance_status: "ACCEPTED", explicitly_accepted_fee: 50000 });
    await reply(env, c.id, "INV-001", "Yes, agreed at 50000");
    const i = await inv(env, c.id, "INV-001");
    expect(i.state).toBe("MAX_OFFER_SENT");
    expect(i.agreed_fee).toBeNull();
    expect(i.offered_fee).toBe(14000);
  });
});

describe("model echoes the current offer", () => {
  it("a clear yes with the offer echoed in requested_fee confirms (no false hallucination penalty)", async () => {
    const env = makeEnv();
    const c = await startedCampaign(env);
    env.ai.next = ai({ intent: "ACCEPT", acceptance_status: "ACCEPTED", requested_fee: 10000, explicitly_accepted_fee: 10000, confidence: 0.95 });
    await reply(env, c.id, "INV-001", "Sure thing, count me in at the fee you mentioned.");
    expect(await inv(env, c.id, "INV-001")).toMatchObject({ state: "CONFIRMED", agreed_fee: 10000 });
  });
});
