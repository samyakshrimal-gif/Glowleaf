import { beforeEach, describe, expect, it, vi } from "vitest";
import { decrypt, encrypt, ownerCookieValue, readOwnerCookie } from "@/lib/google/crypto";
import { bodyText, buildMime, type GmailMessage } from "@/lib/google/gmail";
import { liveEmailProblem, startCampaign, uploadCampaign } from "@/lib/services/workflow";
import { makeEnv, standardWorkbook } from "./helpers";

// Gmail network calls are mocked; everything else is the real code.
const inbox: GmailMessage[] = [];
vi.mock("@/lib/google/gmail", async (orig) => {
  const real = await orig<typeof import("@/lib/google/gmail")>();
  return {
    ...real,
    getAccessToken: vi.fn(async () => ({ token: "t", email: "manager@gmail.com" })),
    listRecentInbox: vi.fn(async () => inbox.map((m) => m.id)),
    getMessage: vi.fn(async (_t: string, id: string) => inbox.find((m) => m.id === id)!),
  };
});
const { pollGmailReplies } = await import("@/lib/services/gmail-inbound");

const account = {
  email: "manager@gmail.com",
  refresh_token_enc: "x",
  access_token_enc: null,
  access_expires_at: null,
  scopes: "",
  connected_at: new Date().toISOString(),
  last_polled_at: null,
  last_error: null,
};

function msg(id: string, from: string, subject: string, text: string): GmailMessage {
  return {
    id,
    threadId: "th",
    internalDate: String(Date.now()),
    payload: {
      mimeType: "text/plain",
      headers: [
        { name: "From", value: from },
        { name: "Subject", value: subject },
      ],
      body: { data: Buffer.from(text).toString("base64url") },
    },
  };
}

describe("token crypto and owner cookie", () => {
  it("encrypts and decrypts; tampering or a wrong secret fails", () => {
    const blob = encrypt("refresh-123", "s1");
    expect(decrypt(blob, "s1")).toBe("refresh-123");
    expect(decrypt(blob, "s2")).toBeNull();
    expect(decrypt(blob.slice(0, -2) + "AA", "s1")).toBeNull();
  });

  it("owner cookie verifies, rejects forgery and expiry", () => {
    const v = ownerCookieValue("Me@Gmail.com", "s1");
    expect(readOwnerCookie(v, "s1")).toBe("me@gmail.com");
    expect(readOwnerCookie(v, "other")).toBeNull();
    expect(readOwnerCookie(v.replace(/^[^.]+/, Buffer.from("evil@x.com|9999999999999").toString("base64url")), "s1")).toBeNull();
    expect(readOwnerCookie(ownerCookieValue("me@gmail.com", "s1", -1), "s1")).toBeNull();
  });
});

describe("MIME building and parsing", () => {
  it("encodes non-ASCII subjects, keeps threading headers, blocks header injection", () => {
    const mime = buildMime(
      { to_email: "riya@example.com\r\nBcc: x@evil.com", subject: "[INV-001] Glowleaf — ₹12,000", text_body: "Hi Riya,\nProposed fee: ₹12,000", message_id: "<a@gmail.com>", in_reply_to: "<b@x>", reference_ids: ["<c@x>", "<b@x>"] },
      "manager@gmail.com",
    );
    const head = mime.split("\r\n\r\n")[0];
    expect(head).toMatch(/^Subject: =\?UTF-8\?B\?/m);
    expect(head).toContain("Message-ID: <a@gmail.com>");
    expect(head).toContain("In-Reply-To: <b@x>");
    expect(head).toContain("References: <c@x> <b@x>");
    expect(head.split("\r\n").filter((l) => l.startsWith("Bcc:"))).toHaveLength(0);
    const body = Buffer.from(mime.split("\r\n\r\n")[1].replace(/\r\n/g, ""), "base64").toString("utf8");
    expect(body).toContain("₹12,000");
  });

  it("reads text/plain, falling back to stripped HTML", () => {
    expect(bodyText(msg("1", "a", "s", "Yes, deal!"))).toBe("Yes, deal!");
    const html: GmailMessage = { id: "2", threadId: "t", payload: { mimeType: "multipart/alternative", parts: [{ mimeType: "text/html", body: { data: Buffer.from("<p>My rate is &#39;12k&#39;</p><blockquote>quoted ₹10,000</blockquote>").toString("base64url") } }] } };
    expect(bodyText(html)).toBe("My rate is '12k'");
  });
});

describe("Gmail as the live channel", () => {
  beforeEach(() => {
    inbox.length = 0;
  });

  it("live mode needs a connected Gmail account", async () => {
    const env = makeEnv({ liveTransport: "gmail" });
    expect(await liveEmailProblem(env.deps)).toMatch(/Gmail isn't connected/);
    await expect(uploadCampaign(env.deps, { fileName: "r.xlsx", bytes: await standardWorkbook(1), mode: "live" })).rejects.toMatchObject({ status: 409 });
    await env.repo.saveGmailAccount(account);
    expect(await liveEmailProblem(env.deps)).toBeNull();
    const none = makeEnv({ liveTransport: null });
    expect(await liveEmailProblem(none.deps)).toMatch(/isn't configured/);
  });

  it("live emails use the gmail transport; replies from invited creators are processed once; strangers are ignored and not stored", async () => {
    const env = makeEnv({ liveTransport: "gmail" });
    await env.repo.saveGmailAccount(account);
    const { campaign } = await uploadCampaign(env.deps, { fileName: "r.xlsx", bytes: await standardWorkbook(1), mode: "live" });
    await startCampaign(env.deps, campaign!.id);
    const [outreach] = await env.repo.listEmails({ campaignId: campaign!.id });
    expect(outreach.transport).toBe("gmail");

    inbox.push(
      msg("g1", "Creator C001 <c001@example.com>", "Re: [INV-001] Glowleaf Creator Collaboration", "Yes, sounds good. Happy to collaborate."),
      msg("g2", "Newsletter <news@shop.com>", "Big sale", "50% off"),
      msg("g3", "manager@gmail.com", "note to self", "hi"),
    );
    const r1 = await pollGmailReplies(env.deps, { force: true });
    expect(r1).toMatchObject({ processed: 1, skipped: 2, error: null });
    const inv = (await env.repo.listInvitations(campaign!.id))[0];
    expect(inv).toMatchObject({ state: "CONFIRMED", agreed_fee: 10000 });
    expect(env.repo.inbound.size).toBe(1); // the newsletter and self-mail were never stored

    const r2 = await pollGmailReplies(env.deps, { force: true });
    expect(r2.processed).toBe(0);
    expect(env.sender.sent.filter((e) => e.kind === "CONFIRMATION")).toHaveLength(1);
  });

  it("does not poll when live email is not Gmail", async () => {
    const env = makeEnv({ liveTransport: "resend" });
    await env.repo.saveGmailAccount(account);
    inbox.push(msg("g9", "c001@example.com", "x", "yes"));
    expect((await pollGmailReplies(env.deps, { force: true })).checked).toBe(0);
  });
});

describe("live safety limits", () => {
  it("rejects a live upload above the per-upload cap and a start above the daily cap", async () => {
    const env = makeEnv({ liveTransport: "gmail", liveMaxInvitations: 3, liveDailyEmailLimit: 4 });
    await env.repo.saveGmailAccount(account);
    await expect(uploadCampaign(env.deps, { fileName: "r.xlsx", bytes: await standardWorkbook(4), mode: "live" })).rejects.toMatchObject({ status: 422, code: "LIVE_LIMIT_EXCEEDED" });
    const a = await uploadCampaign(env.deps, { fileName: "a.xlsx", bytes: await standardWorkbook(3), mode: "live" });
    await startCampaign(env.deps, a.campaign!.id); // 3 live emails today
    const b = await uploadCampaign(env.deps, { fileName: "b.xlsx", bytes: await standardWorkbook(2), mode: "live" });
    await expect(startCampaign(env.deps, b.campaign!.id)).rejects.toMatchObject({ status: 429, code: "LIVE_DAILY_LIMIT" });
  });
});
