import { describe, expect, it } from "vitest";
import { extractAmounts, heuristicClassify, stripQuotedText } from "@/lib/ai/heuristics";
import { mergeClassification } from "@/lib/ai/merge";
import { hmacSignature, parseInboundRequest } from "@/lib/email/inbound";

const h = (text: string, offer = 10000) => heuristicClassify(text, "", offer).classification;

describe("deterministic reply reader", () => {
  it.each([
    ["Yes, sounds good. Happy to collaborate.", "ACCEPT"],
    ["Sure, count me in!", "ACCEPT"],
    ["My usual rate is ₹12,000. Can you do that?", "COUNTEROFFER"],
    ["I charge 18k for this type of collaboration.", "COUNTEROFFER"],
    ["Sorry, I'm not interested in this campaign.", "DECLINE"],
    ["Let me think about it.", "UNCLEAR"],
    ["Maybe, depends on the campaign.", "UNCLEAR"],
    ["Can you share more details?", "UNCLEAR"],
    ["I can do this, but I require category exclusivity for 30 days.", "EXCLUSIVITY_REQUEST"],
    ["I would also like additional payment for usage rights in paid advertisements.", "PAID_AD_USAGE_REQUEST"],
    ["I can do ₹15,000, but I also need exclusivity and permission to reuse the video in ads.", "MULTIPLE_CONDITIONS"],
    ["Please remove me from your mailing list. Do not contact me again.", "OPT_OUT"],
  ])("%s → %s", (text, intent) => {
    expect(h(text).intent).toBe(intent);
  });

  it("reads amounts in Indian formats and ignores non-fees", () => {
    expect(extractAmounts("₹12,000").map((a) => a.value)).toEqual([12000]);
    expect(extractAmounts("1.2 lakh").map((a) => a.value)).toEqual([120000]);
    const a = extractAmounts("I have 50k followers, need 15k, 30 days, 2 reels");
    expect(a.filter((x) => x.money).map((x) => x.value)).toEqual([15000]);
  });

  it("strips quoted history", () => {
    expect(stripQuotedText("Yes!\n\nOn Mon, 1 Dec 2026, Glowleaf wrote:\n> Proposed fee: ₹10,000")).toBe("Yes!");
  });

  it("merge: model failure falls back to the deterministic reading and records the error", () => {
    const c = mergeClassification("Not interested", "", 10000, { ok: false, error: "Gemini output failed schema validation" });
    expect(c).toMatchObject({ source: "heuristic", intent: "DECLINE", ai_error: "Gemini output failed schema validation" });
  });
});

describe("inbound webhook signatures", () => {
  const secret = "test-secret";
  const body = JSON.stringify({ from: "Riya <riya@example.com>", subject: "Re: [INV-001] x", text: "Yes", messageId: "<a@b>", references: "<x@y> <z@w>" });

  it("accepts a valid HMAC signature", async () => {
    const headers = new Headers({ "x-glowleaf-signature": hmacSignature(secret, body) });
    const input = await parseInboundRequest(body, headers, secret, undefined);
    expect(input).toMatchObject({ provider: "generic", providerMessageId: "<a@b>", references: ["<x@y>", "<z@w>"] });
  });

  it("rejects an invalid signature with 401", async () => {
    const headers = new Headers({ "x-glowleaf-signature": "sha256=deadbeef" });
    await expect(parseInboundRequest(body, headers, secret, undefined)).rejects.toMatchObject({ status: 401 });
  });

  it("rejects a tampered body", async () => {
    const headers = new Headers({ "x-glowleaf-signature": hmacSignature(secret, body) });
    await expect(parseInboundRequest(body.replace("Yes", "No"), headers, secret, undefined)).rejects.toMatchObject({ status: 401 });
  });
});
