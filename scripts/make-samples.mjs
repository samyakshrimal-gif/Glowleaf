// Generates sample workbooks in public/samples (run: node scripts/make-samples.mjs).
import ExcelJS from "exceljs";

async function write(path, creators, invitations) {
  const wb = new ExcelJS.Workbook();
  const c = wb.addWorksheet("Creators");
  c.addRow(["creator_id", "name", "email", "niche", "standard_fee", "max_fee"]);
  creators.forEach((r) => c.addRow(r));
  const i = wb.addWorksheet("Invitations");
  i.addRow(["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"]);
  invitations.forEach((r) => i.addRow(r));
  await wb.xlsx.writeFile(path);
}

const creators = [
  ["C001", "Riya Kapoor", "riya.kapoor@example.com", "Skincare", 10000, 14000],
  ["C002", "Arjun Mehta", "arjun.mehta@example.com", "Men's grooming", 8000, 11000],
  ["C003", "Sana Sheikh", "sana.sheikh@example.com", "Beauty", 12000, 15000],
  ["C004", "Kavya Iyer", "kavya.iyer@example.com", "Wellness", 9000, 12000],
  ["C005", "Neha Joshi", "neha.joshi@example.com", "Skincare", 15000, 18000],
];
const inv = (id, c) => [id, c, "Glow Serum Launch", "1 Reel and 2 Stories", "2026-12-15", "manager@example.com"];
await write("public/samples/Glowleaf_Demo_5_Creators.xlsx", creators, ["C001", "C002", "C003", "C004", "C005"].map((c, n) => inv(`INV-00${n + 1}`, c)));
await write(
  "public/samples/Glowleaf_Invalid_Example.xlsx",
  [creators[0], ["C002", "Arjun Mehta", "", "Men's grooming", 8000, 11000], ["C003", "Sana Sheikh", "sana.sheikh@example.com", "Beauty", 15000, 12000]],
  [inv("INV-001", "C001"), inv("INV-002", "C009"), ["INV-003", "C003", "Glow Serum Launch", "1 Reel", "2026-12-15", ""]],
);
console.log("samples written");
