import { describe, expect, it } from "vitest";
import { readWorkbook } from "@/lib/workbook/parse";
import { parseDate, parseFee, validateWorkbook } from "@/lib/workbook/validate";
import { uploadCampaign, ServiceError } from "@/lib/services/workflow";
import { CREATOR_HEADER, INVITE_HEADER, creator, invite, makeEnv, standardWorkbook, workbook, type Row } from "./helpers";
import { readFileSync } from "node:fs";

async function validate(sheets: Record<string, Row[]>) {
  return validateWorkbook(await readWorkbook(await workbook(sheets)), "2026-12-01");
}
const ok = (creators: Row[] = [creator("C001")], invites: Row[] = [invite("INV-001", "C001")]) => ({
  Creators: [CREATOR_HEADER, ...creators],
  Invitations: [INVITE_HEADER, ...invites],
});

/** Upload must reject and send zero emails. */
async function expectRejectedNoEmail(sheets: Record<string, Row[]>, code: string) {
  const env = makeEnv();
  const bytes = await workbook(sheets);
  await expect(uploadCampaign(env.deps, { fileName: "x.xlsx", bytes, mode: "demo" })).rejects.toMatchObject({ status: 422 });
  const r = validateWorkbook(await readWorkbook(bytes), "2026-12-01");
  expect(r.ok).toBe(false);
  expect(r.errors.map((e) => e.code)).toContain(code);
  expect(env.sender.sent).toHaveLength(0);
  expect(env.repo.campaigns.size).toBe(0);
  return r;
}

describe("workbook validation", () => {
  it("1. accepts the supplied template", async () => {
    const r = validateWorkbook(await readWorkbook(readFileSync("Glowleaf_Input_Template.xlsx")), "2026-12-01");
    expect(r.ok).toBe(true);
    expect(r.creators).toHaveLength(1);
    expect(r.invitations[0]).toMatchObject({ invite_id: "INV-001", creator_id: "C001", post_deadline: "2026-12-15", manager_email: "manager@example.com" });
  });

  it("2. missing Creators sheet", async () => {
    const r = await expectRejectedNoEmail({ Invitations: [INVITE_HEADER, invite("INV-001", "C001")] }, "MISSING_SHEET");
    expect(r.errors[0].sheet).toBe("Creators");
  });

  it("3. missing Invitations sheet", async () => {
    await expectRejectedNoEmail({ Creators: [CREATOR_HEADER, creator("C001")] }, "MISSING_SHEET");
  });

  it("4. missing required column", async () => {
    const r = await expectRejectedNoEmail({ Creators: [CREATOR_HEADER.slice(0, 5), creator("C001").slice(0, 5)], Invitations: [INVITE_HEADER, invite("INV-001", "C001")] }, "MISSING_COLUMN");
    expect(r.errors[0]).toMatchObject({ sheet: "Creators", field: "max_fee" });
  });

  it("5. unknown creator_id", async () => {
    const r = await expectRejectedNoEmail(ok([creator("C001")], [invite("INV-001", "C999")]), "UNKNOWN_CREATOR");
    expect(r.errors[0]).toMatchObject({ sheet: "Invitations", row: 2, field: "creator_id" });
  });

  it("6. missing creator email", async () => {
    await expectRejectedNoEmail(ok([["C001", "Riya", null, "Skincare", 10000, 14000]]), "MISSING_EMAIL");
  });

  it("7. missing manager email", async () => {
    await expectRejectedNoEmail(ok(undefined, [["INV-001", "C001", "Glow", "1 Reel", "2026-12-15", null]]), "MISSING_MANAGER_EMAIL");
  });

  it("8. invalid email", async () => {
    await expectRejectedNoEmail(ok([creator("C001", 10000, 14000, "not-an-email")]), "INVALID_EMAIL");
  });

  it("9. missing invitation ID", async () => {
    await expectRejectedNoEmail(ok(undefined, [[null, "C001", "Glow", "1 Reel", "2026-12-15", "m@example.com"]]), "MISSING_INVITE_ID");
  });

  it("10. duplicate invitation ID", async () => {
    const r = await expectRejectedNoEmail(ok([creator("C001"), creator("C002")], [invite("INV-001", "C001"), invite("INV-001", "C002")]), "DUPLICATE_INVITE_ID");
    expect(r.errors[0].row).toBe(3);
  });

  it("11. invalid standard fee", async () => {
    await expectRejectedNoEmail(ok([["C001", "Riya", "r@example.com", "Skincare", "ten thousand", 14000]]), "INVALID_FEE");
    await expectRejectedNoEmail(ok([["C001", "Riya", "r@example.com", "Skincare", -5, 14000]]), "INVALID_FEE");
  });

  it("12. maximum fee below standard fee", async () => {
    await expectRejectedNoEmail(ok([creator("C001", 15000, 12000)]), "MAX_BELOW_STANDARD");
  });

  it("13. missing campaign", async () => {
    await expectRejectedNoEmail(ok(undefined, [["INV-001", "C001", null, "1 Reel", "2026-12-15", "m@example.com"]]), "MISSING_VALUE");
  });

  it("14. invalid posting deadline", async () => {
    await expectRejectedNoEmail(ok(undefined, [["INV-001", "C001", "Glow", "1 Reel", "2026-02-30", "m@example.com"]]), "INVALID_DATE");
    await expectRejectedNoEmail(ok(undefined, [["INV-001", "C001", "Glow", "1 Reel", "next week", "m@example.com"]]), "INVALID_DATE");
  });

  it("15. empty workbook / empty sheets", async () => {
    await expectRejectedNoEmail({ Creators: [CREATOR_HEADER], Invitations: [INVITE_HEADER] }, "EMPTY_SHEET");
    await expectRejectedNoEmail({ Sheet1: [] }, "MISSING_SHEET");
  });

  it("16. multiple creators and invitations, all preserved in order", async () => {
    const env = makeEnv();
    const { campaign, validation } = await uploadCampaign(env.deps, { fileName: "r.xlsx", bytes: await standardWorkbook(14), mode: "demo" });
    expect(validation).toMatchObject({ ok: true, creatorCount: 14, invitationCount: 14 });
    const invs = await env.repo.listInvitations(campaign!.id);
    expect(invs.map((i) => i.invite_code)).toEqual(Array.from({ length: 14 }, (_, i) => `INV-${String(i + 1).padStart(3, "0")}`));
    expect(env.sender.sent).toHaveLength(0); // upload never sends
  });

  it("reports every error in one pass, with sheet/row/field", async () => {
    const r = await validate(ok([creator("C001", 15000, 12000), ["C002", "X", "bad", "S", 1, 2]], [invite("INV-001", "C404"), ["INV-002", "C002", "Glow", "1 Reel", "2026-12-15", null]]));
    expect(r.errors.length).toBeGreaterThanOrEqual(4);
    for (const e of r.errors) expect(e.sheet).toBeTruthy();
  });

  it("is tolerant of header case/spacing, extra columns and blank rows", async () => {
    const r = await validate({
      creators: [["Creator ID", " Name ", "EMAIL", "niche", "Standard Fee", "Max Fee", "notes"], creator("C001"), [], ["C002", "B", "b@example.com", "", "₹12,000", "15,000"]],
      INVITATIONS: [[...INVITE_HEADER, "extra"], invite("INV-001", "C001"), invite("INV-002", "C002")],
    });
    expect(r.ok).toBe(true);
    expect(r.creators[1]).toMatchObject({ standard_fee: 12000, max_fee: 15000 });
  });

  it("rejects the same creator invited twice to the same campaign", async () => {
    const r = await validate(ok([creator("C001")], [invite("INV-001", "C001"), invite("INV-002", "C001")]));
    expect(r.errors.map((e) => e.code)).toContain("DUPLICATE_INVITATION");
  });

  it("rejects non-xlsx uploads", async () => {
    const env = makeEnv();
    await expect(uploadCampaign(env.deps, { fileName: "x.csv", bytes: Buffer.from("a,b"), mode: "demo" })).rejects.toBeInstanceOf(ServiceError);
    await expect(uploadCampaign(env.deps, { fileName: "x.xlsx", bytes: Buffer.from("not a zip"), mode: "demo" })).rejects.toMatchObject({ status: 422 });
  });

  it("blocks a duplicate live upload while the first is active", async () => {
    const env = makeEnv();
    const bytes = await standardWorkbook(2);
    await uploadCampaign(env.deps, { fileName: "r.xlsx", bytes, mode: "live" });
    await expect(uploadCampaign(env.deps, { fileName: "r.xlsx", bytes, mode: "live" })).rejects.toMatchObject({ status: 409, code: "DUPLICATE_UPLOAD" });
  });

  it("parses fees and dates per the documented rules", () => {
    expect(parseFee("₹12,500")).toBe(12500);
    expect(parseFee("Rs. 9000")).toBe(9000);
    expect(parseFee("abc")).toBeNull();
    expect(parseDate("2026-12-15")).toBe("2026-12-15");
    expect(parseDate("15/12/2026")).toBe("2026-12-15");
    expect(parseDate("15 December 2026")).toBe("2026-12-15");
    expect(parseDate(new Date(Date.UTC(2026, 11, 15)))).toBe("2026-12-15");
    expect(parseDate(46371)).toBe("2026-12-15");
    expect(parseDate("31/02/2026")).toBeNull();
  });
});
